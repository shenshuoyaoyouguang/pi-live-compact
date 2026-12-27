// Adapted from the Penro Loop integration in DSH Live Compact.
// Apache-2.0 portions by Xiangjin Xie. See NOTICE and LICENSE-PENRO.
import { hostEffect, signal, storeOp } from "../protocol.js";
import { appendOnlyReason, protectedReason, sessionPaused } from "../archive/guards.js";
import { failedCalls, readTargets } from "../archive/targets.js";
import { compactionRoom, reserveTokens, shouldCancelCompaction } from "../planner/compact-guard.js";
import { planIngress } from "../planner/l1.js";
import { applyShadowGate, planCuts, selectCuts } from "../planner/l2.js";
import { renderCut } from "../planner/cards.js";
import { inventoryContext } from "../inventory/context.js";
import { groupsOf, prefixKey, soloCall } from "../inventory/groups.js";
import { isCard, itemsFromProjection, projectionHasCompaction, textOf } from "../model/messages.js";
import { estimateTokens, safeSliceStart } from "../model/tokens.js";
import { batchCost } from "../model/message-tokens.js";
import { PolicyController } from "./decide.js";
import { resolveModelConservatism, resolvePreset, resolvePriceRates, resolvePricingCliff } from "./pricing.js";
import { archivePlans, foldDrafts, makeGrant, planFold, planUrgentWork } from "./fold-plan.js";
import { cloneSnapshot, createSnapshot, decodeGrant, encodeGrant, restorePolicy, snapshotPolicy } from "./state.js";

export const PAUSED = "Stage fold paused after repeated rejections; do not retry fold—continue the task normally (automatic compaction remains active)";
const URGENT_GAP = 4;
const POST_FOLD_GAP = 8;
const MIN_URGENT_RELIEF = 256;

// Capture only immutable identifiers and restrictions. The live grant is
// revoked at turn_end, before any pending projection edits are applied.
function followUpScope({ user, revisionOnly, bypass, spans, blocks }) {
  return { user, revisionOnly, bypass, spans: new Map(spans), blocks: new Map(blocks) };
}

// Compare like the original JSON array, including missing route components.
function sameRoute(a, b) {
  const key = route => route && JSON.stringify([route.provider, route.api, route.id, route.window, route.reserve]);
  return key(a) === key(b);
}

// A Session lives for one reduction over a private copy of the snapshot.
// Only data is written back. Maps and sets retain their insertion order.
class Session {
  constructor(snapshot, ctx, log) {
    this.snapshot = snapshot;
    this.ctx = ctx;
    this.log = log;
    this.settings = { ...ctx.config, preset: snapshot.preset };
    this.planUrgentWork = (groups, work, est, summaries, tier, memo) =>
      planUrgentWork(groups, work, est, summaries, tier, memo, ctx);
    this.policy = restorePolicy(snapshot, this.planUrgentWork);
    Object.assign(this, snapshot.pricing, snapshot.rejection);
    this.route = snapshot.route;
    this.window = snapshot.window;
    this.reserve = snapshot.reserve;
    this.room = snapshot.room;
    this.steps = snapshot.steps;
    this.latest = snapshot.latest;
    this.stats = snapshot.stats;
    this.pending = new Map(snapshot.offloadTrials.pending);
    this.resolved = new Map(snapshot.offloadTrials.resolved);
    this.lastRead = new Map(snapshot.offloadTrials.lastRead);
    this.recalledThisTurn = new Set(snapshot.offloadTrials.recalledThisTurn);
    this.receipts = new Set(snapshot.receipts);
    this.reviewSummary = snapshot.reviewSummary;
    this.grant = decodeGrant(snapshot.grant);
    this.intent = snapshot.intent;
    this.prepared = snapshot.prepared;
    if (this.prepared && sameRoute(this.prepared.route, this.route)) this.prepared.route = this.route;
    this.proposed = snapshot.proposed;
    this.followUp = snapshot.followUp && { ...snapshot.followUp, scope: decodeGrant(snapshot.followUp.scope) };
    this.lastRequest = snapshot.lastRequest;
    this.noticeDelivered = snapshot.noticeDelivered;
    this.ignoreStreak = snapshot.ignoreStreak;
    this.noticeCooldown = snapshot.noticeCooldown;
    this.urgentCooldown = snapshot.urgentCooldown;
    this.postFoldUntil = snapshot.postFoldUntil;
    this.exchangeTokens = snapshot.exchangeTokens;
  }

  finish() {
    const { rates, tier, cliff, cacheWriteMultiplier, strikes, consecutive, cooldown, paused } = this;
    return Object.assign(this.snapshot, snapshotPolicy(this.policy), {
      modelId: this.route?.id ?? null, window: this.window, reserve: this.reserve, room: this.room, route: this.route,
      pricing: { rates, tier, cliff, cacheWriteMultiplier },
      steps: this.steps, latest: this.latest, stats: this.stats,
      offloadTrials: {
        pending: [...this.pending], resolved: [...this.resolved],
        lastRead: [...this.lastRead], recalledThisTurn: [...this.recalledThisTurn],
      },
      receipts: [...this.receipts], reviewSummary: this.reviewSummary,
      grant: encodeGrant(this.grant) ?? null, intent: this.intent ?? null,
      prepared: this.prepared ?? null, proposed: this.proposed ?? null,
      followUp: this.followUp ? { ...this.followUp, scope: encodeGrant(this.followUp.scope) } : null,
      lastRequest: this.lastRequest ?? null,
      noticeDelivered: this.noticeDelivered, ignoreStreak: this.ignoreStreak,
      noticeCooldown: this.noticeCooldown, urgentCooldown: this.urgentCooldown,
      postFoldUntil: this.postFoldUntil, exchangeTokens: this.exchangeTokens,
      rejection: { strikes, consecutive, cooldown, paused },
    });
  }

  setPreset(value) {
    const preset = resolvePreset(value);
    if (preset === this.settings.preset) return;
    this.settings.preset = preset;
    this.invalidate(false);
    this.policy = this.proposed = undefined;
    this.steps = 0;
    this.resetRejections();
    this.pending.clear();
    this.resolved.clear();
    this.receipts.clear();
    this.lastRead.clear();
    this.recalledThisTurn.clear();
  }

  configure(ctx, piSettings = ctx.settings) {
    const { id, provider, api, cost, contextWindow } = ctx.model ?? {};
    const usage = ctx.getContextUsage?.();
    const window = usage?.contextWindow || contextWindow || 200000;
    this.window = window;
    this.room = compactionRoom(ctx.model, piSettings, usage);
    const reserve = reserveTokens(ctx.model, piSettings);
    this.reserve = reserve;
    const route = { provider, api, id, window, reserve };
    if (!sameRoute(route, this.route)) this.invalidate();
    this.route = route;
    if (this.prepared && sameRoute(this.prepared.route, route)) this.prepared.route = route;
    if (Number.isSafeInteger(usage?.tokens) && usage.tokens >= 0) this.latest = usage.tokens;
    this.stats.peak = Math.max(this.stats.peak, this.latest);
    this.rates = resolvePriceRates(id, undefined, cost);
    const { preset, foldConservatism, activeWorkHysteresis } = this.settings;
    this.tier = { preset, ...resolveModelConservatism(id, foldConservatism, preset, activeWorkHysteresis) };
    const ratio = cost?.cacheWrite / cost?.input;
    this.cacheWriteMultiplier = Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
    this.cliff = resolvePricingCliff(id);
    const config = {
      ...this.tier, usableWindow: Math.max(1, window - reserve), rates: this.rates,
      cliff: this.cliff, cacheWriteMultiplier: this.cacheWriteMultiplier, planUrgentWork: this.planUrgentWork,
    };
    if (this.policy) this.policy.updateConfig(config);
    else this.policy = new PolicyController(config);
    return this;
  }

  invalidate(clearOps = true) {
    if (clearOps) this.snapshot.pendingStoreOps = [];
    this.followUp = this.lastRequest = undefined;
    this.invalidateProjection();
  }

  // An L2 edit revokes the current projection, but the next request must
  // still be restricted to the fingerprints of the original invitation.
  invalidateProjection() {
    this.grant = this.intent = undefined;
    this.noticeDelivered = false;
  }

  resetIgnores() {
    this.noticeDelivered = false;
    this.ignoreStreak = this.noticeCooldown = this.urgentCooldown = 0;
  }

  resetRejections() {
    this.resetIgnores();
    this.postFoldUntil = 0;
    this.exchangeTokens = 0;
    this.strikes = this.consecutive = this.cooldown = 0;
    this.paused = false;
  }

  foldPaused() {
    return this.paused || this.steps < this.cooldown;
  }

  reject(reason) {
    this.strikes++;
    this.consecutive++;
    if (/shadow backup is full|unavailable session archive/i.test(reason)) {
      this.paused = true;
      this.cooldown = this.steps + 12;
    } else if (this.strikes >= 2 || this.consecutive >= 3) {
      this.paused = true;
      this.cooldown = this.steps + Math.min(32, 8 * (this.consecutive - 1));
    }
    if (this.paused) this.invalidate();
    this.log({ event: "fold_rejected", strikes: this.strikes, paused: this.paused, cooldown: this.cooldown });
  }

  onUserTurn() {
    this.prepared = undefined;
    this.invalidate();
    this.resetIgnores();
    this.strikes = 0;
    this.paused = false;
    this.lastRead.clear();
    this.recalledThisTurn.clear();
    this.reviewSummary = true;
    this.expireOffloads(true);
    this.policy?.onUserTurn();
  }

  onNativeCompacted() {
    this.prepared = undefined;
    this.stats.native++;
    this.receipts.clear();
    this.invalidate();
    this.proposed = undefined;
    this.latest = 0;
    this.resetRejections();
    this.policy?.resetStepBaseline();
    this.policy?.onCompacted({ kind: "native", removedTokens: 0, summaryTokens: 0, removedSummaryCount: 0 });
  }

  recordOffload(target, saved, path) {
    if (this.pending.has(target) || this.resolved.has(target)) return;
    this.stats.offloads++;
    this.stats.saved += saved;
    this.pending.set(target, { step: this.steps, file: path && this.ctx.paths.basename(path), registeredAt: this.policy.registerOffload() });
    if (this.pending.size > 256) this.pending.delete(this.pending.keys().next().value);
  }

  resolveOffload(target) {
    this.resolved.set(target, this.pending.get(target));
    this.pending.delete(target);
    if (this.resolved.size > 256) this.resolved.delete(this.resolved.keys().next().value);
  }

  expireOffloads(force = false) {
    if (this.settings.preset === "experimental") return;
    for (const [key, { step }] of this.pending) {
      if (!force && this.steps - step < Math.round(this.policy.getReuseTau())) continue;
      this.resolveOffload(key);
      this.policy.onOffloadOutcome(false);
    }
  }

  recordRecall(target, source) {
    // The research presets retain their original per-read / per-turn semantics.
    this.reread(this.settings.preset === "latest" ? source : target);
  }

  reread(target) {
    if (!this.policy || !target || target === "fold:index" || this.resolved.has(target)) return;
    const trial = this.pending.get(target);
    if (trial) {
      this.resolveOffload(target);
      this.stats.reread++;
      if (this.settings.preset === "experimental") this.policy.registerReread(trial.registeredAt);
      else this.policy.onOffloadOutcome(true);
      return;
    }
    if (target.startsWith("ingress:")) return;
    if (this.settings.preset === "latest") {
      if (target === "catalog" || target.startsWith("catalog/")) return;
      // Saturate instead of evicting a source that a later page could count again.
      if (this.recalledThisTurn.has(target) || this.recalledThisTurn.size >= 256) return;
      this.recalledThisTurn.add(target);
    }
    if (this.policy.onReuseObserved(this.policy.getReuseTau(), true) !== false) this.stats.miss++;
  }

  recordUsage(message) {
    const u = message?.usage;
    if (!u || ["aborted", "error"].includes(message.stopReason)) return;
    const cached = u.cacheRead ?? u.input_tokens_details?.cached_tokens ?? 0;
    const input = u.input_tokens ?? u.input + cached + (u.cacheWrite ?? 0);
    if (!Number.isSafeInteger(input) || input < cached) return;
    this.stats.input += input;
    this.stats.cached += cached;
    this.stats.peak = Math.max(this.stats.peak, input);
  }

  rejectAttempt(reason, anchor) {
    // queue() runs before observe(). Remove the live grant immediately so
    // a matching error result cannot be charged a second time.
    const scope = this.grant;
    this.invalidate();
    this.reject(reason);
    if (anchor && scope && !scope.retry && !this.foldPaused()) {
      this.followUp = { kind: "retry", scope: followUpScope(scope), anchor, step: this.steps + 1 };
    }
  }

  observe(message, results = [], root, entryId) {
    const failed = failedCalls(results);
    const calls = Array.isArray(message?.content) ? message.content.filter(b => b.type === "toolCall") : [];
    const contextCalls = calls.filter(c => c.name === "live_compact_context");
    const rejected = contextCalls.some(c => failed.has(c.id) && ["fold", "replace"].includes(c.arguments?.action));
    const anchor = entryId && "r" + entryId;
    // Pi can return a schema error before invoking the tool at all.
    if (this.grant && rejected) this.rejectAttempt("Invalid fold arguments", calls.length === 1 && anchor);

    this.steps++;
    if (this.noticeDelivered && !this.intent) {
      const scope = this.grant;
      this.ignoreStreak++;
      this.noticeCooldown = this.steps + Math.min(32, 8 * 2 ** (this.ignoreStreak - 1));
      this.urgentCooldown = this.steps + URGENT_GAP;
      this.invalidate();
      // A successful solitary search may use the original invitation on
      // the next step. It never reissues the notice or renews a retry.
      const search = contextCalls[0];
      if (anchor && calls.length === 1 && search?.arguments?.action === "find" &&
          !failed.has(search.id) && scope && !scope.retry) {
        this.followUp = { kind: "search", scope: followUpScope(scope), anchor, step: this.steps };
      }
    }
    this.grant = undefined;
    this.noticeDelivered = false;
    this.expireOffloads();
    if (!Array.isArray(message?.content)) return;
    const files = new Set();
    const targets = new Set();
    for (const call of message.content) {
      if (call.type !== "toolCall" || failed.has(call.id)) continue;
      const raw = typeof call.arguments === "string" ? call.arguments : JSON.stringify(call.arguments);
      const parsed = readTargets(call.name, raw, root, true, this.ctx);
      for (const target of parsed.targets) targets.add(target);
      for (const path of parsed.files) files.add(path);
    }
    for (const target of targets) {
      // A filesystem read and the recall tool may refer to the same trial.
      const trial = [...this.pending, ...this.resolved].find(([, info]) => info.file === target);
      this.reread(trial?.[0] ?? target);
    }
    for (const path of files) {
      if (path.length > 4096) continue;
      const previous = this.lastRead.get(path);
      if (previous && previous !== this.steps) this.policy.onReuseObserved(this.steps - previous, false);
      if (this.lastRead.size >= 1024) this.lastRead.delete(this.lastRead.keys().next().value);
      this.lastRead.set(path, this.steps);
    }
  }

  // A later extension can replace our drafts. Charge only edits Pi actually projected.
  reconcile(items) {
    const proposed = this.proposed;
    if (!proposed) return;
    this.proposed = undefined;
    if (proposed.cuts) {
      // One source can project multiple messages. A trailing note must not hide a committed card.
      const expected = new Map(proposed.cuts.map(cut => [cut.targetId, cut.cardText]));
      const confirmed = new Set();
      for (const { sourceId, message } of items) {
        if (message.role === "toolResult" && expected.has(sourceId) &&
            textOf(message.content) === expected.get(sourceId)) confirmed.add(sourceId);
      }
      const applied = proposed.cuts.filter(cut => confirmed.has(cut.targetId));
      if (applied.length) this.onLocalPrune(applied, items);
      return;
    }
    const visible = new Map(items.map(item => [item.sourceId, textOf(item.message.content)]));
    let appliedCount = 0, saved = 0;
    for (const plan of proposed.plans) {
      const [first, ...rest] = plan.ids;
      if (plan.summary === null ? visible.has(first) : visible.get(first) !== plan.summary) continue;
      if (rest.some(id => visible.has(id))) continue;
      const observation = plan.observation;
      this.policy.onSurfaceDelta(observation.summaryTokens - observation.removedTokens);
      this.resetRejections();
      this.postFoldUntil = this.steps + POST_FOLD_GAP;
      this.exchangeTokens = proposed.exchangeTokens ?? 0;
      if (plan.correction) {
        this.log({ event: "correction", target: plan.target });
        continue;
      }
      appliedCount++;
      this.stats.folds++;
      saved += observation.removedTokens - observation.summaryTokens;
      this.policy.onCompacted(observation);
      this.log({ event: "stage_fold", target: plan.target, ...observation });
    }
    this.stats.saved += Math.max(0, saved);
    if (saved > (proposed.exchangeTokens ?? 0) && appliedCount === proposed.plans.length) {
      this.receipts.clear();
      this.receipts.add(proposed.callId);
    }
  }

  onLocalPrune(cuts, items) {
    this.invalidateProjection();
    const inv = inventoryContext(groupsOf(items, undefined, this.ctx));
    const latestUser = items.findLastIndex(item => item.message.role === "user");
    const savings = { active: 0, done: 0 };
    for (const cut of cuts) {
      const index = items.findIndex(item => item.sourceId === cut.targetId);
      savings[index < latestUser ? "done" : "active"] += cut.tokens - cut.cardTokens;
    }
    const delta = -savings.done - savings.active;
    this.stats.cuts += cuts.length;
    this.stats.saved -= delta;
    this.policy.onSurfaceDelta(delta);
    if (savings.done) this.policy.onLocalWorkPruned("done", inv.completedTokens, savings.done);
    if (savings.active) this.policy.onLocalWorkPruned("active", inv.activeTotalTokens, savings.active);
    this.log({ event: "local_prune", delta, ...savings });
  }

  notice(items) {
    if (!this.settings.stageFold || this.foldPaused()) return;
    if (this.intent || this.followUp?.step > this.steps) return;
    const groups = groupsOf(items, this.log, this.ctx);
    const key = prefixKey(groups, this.ctx);
    // configure() refreshes pressure and peak usage independently. A second
    // callback cannot create another economic step or replace a scoped offer.
    if (this.lastRequest?.step === this.steps) {
      if (this.lastRequest.key !== key) {
        this.grant = undefined;
        this.noticeDelivered = false;
      }
      return this.noticeDelivered ? this.grant?.notice : undefined;
    }
    const follow = this.followUp;
    this.invalidate();
    this.lastRequest = { step: this.steps, key };
    const measured = groups.reduce((sum, g) => sum + g.tokens, 0);
    const quiet = this.steps < Math.max(this.noticeCooldown, this.postFoldUntil);
    const allowUrgent = this.steps >= this.urgentCooldown;
    const minimumRelief = this.steps < this.postFoldUntil ? this.exchangeTokens + MIN_URGENT_RELIEF : 0;
    const decision = this.policy.decide(groups, Math.max(measured, this.latest), {
      quiet, allowUrgent, minimumRelief, deferNotice: true,
    });
    this.decision = decision;
    const anchor = groups.at(-1);
    if (follow && (follow.step !== this.steps || follow.anchor !== anchor?.id || !anchor.complete || !anchor.maintenance)) return;
    if (!follow && (!allowUrgent || (quiet && !decision.urgent))) return;

    const prior = follow?.scope;
    const revision = prior ? prior.revisionOnly :
      (decision.shouldNotify || this.reviewSummary) && !decision.authorizedSummaryIds.length && !decision.urgent;
    if (this.settings.preset === "experimental" && revision) {
      const ids = decision.inventory.summaryNodes.slice(-8).map(g => g.id);
      if (ids.length) {
        decision.revisionOnly = true;
        decision.authorizedSummaryIds = ids;
        decision.authorizedIds = [...ids, ...(decision.shouldNotify || prior ? decision.authorizedWorkIds : [])];
        decision.shouldNotify = true;
      }
    }
    this.reviewSummary = false;
    if (!follow && !decision.shouldNotify) return;
    const grant = makeGrant(groups, decision, this.tier, prior, this.log, this.policy.est, this.ctx);
    if (!grant) return;
    // Only a meaningful reduction in the *visible* ranges may interrupt
    // post-fold pacing. Budget for both a checkpoint and the next exchange.
    const bypass = this.steps < this.postFoldUntil && (decision.urgent || prior?.bypass);
    if (bypass && grant.relief < minimumRelief) return;
    this.grant = { ...grant, key, bypass, retry: follow?.kind === "retry" };
    this.noticeDelivered = follow?.kind !== "search";
    if (this.noticeDelivered) {
      this.policy.onNoticeDelivered(decision);
      return grant.notice;
    }
  }

  queue(callId, changes, items, state) {
    if (this.foldPaused()) throw Error(PAUSED);
    const groups = groupsOf(items, undefined, this.ctx);
    try {
      const active = soloCall(groups, callId);
      if (this.intent || !this.grant || this.grant.key !== prefixKey(groups.slice(0, -1), this.ctx)) throw Error("No current fold notice");
      const plans = planFold(groups, this.grant, changes, this.ctx);
      const receipt = { queued: plans.map(plan => plan.target), boundary: "turn_end" };
      // Corrections append a fact while keeping the original checkpoint.
      const saved = plans.reduce((n, p) => n + (p.correction ? 0 : p.observation.removedTokens)
        - p.observation.summaryTokens, 0);
      const exchangeBudget = this.grant.bypass ? saved - MIN_URGENT_RELIEF : Infinity;
      if (active.tokens + estimateTokens(JSON.stringify(receipt)) > exchangeBudget) {
        throw Error("Insufficient net saving after maintenance exchange");
      }
      const archived = archivePlans(plans, state, this.ctx);
      const intent = { callId, active: active.id, plans: archived.plans, key: this.grant.key, exchangeBudget };
      return { records: archived.records, intent, receipt, anchor: groups.at(-1)?.id };
    } catch (error) {
      this.rejectAttempt(error.message, error.message !== "Fold must be called alone" && groups.at(-1)?.id);
      throw error;
    }
  }

  commit(event, items, state) {
    const intent = this.intent;
    this.invalidate();
    const groups = groupsOf(items, undefined, this.ctx);
    const active = soloCall(groups, intent.callId, true);
    if (intent.active !== active.id || event.messageEntryId !== active.ids[0] ||
        event.toolResultEntryIds.length !== 1 || event.toolResultEntryIds[0] !== active.ids[1] ||
        event.outcome !== "completed" || intent.key !== prefixKey(groups.slice(0, -1), this.ctx) ||
        event.entries.some(e => e.type === "compaction" || intent.plans.some(p => p.ids.includes(e.targetId)))) {
      throw Error("Stale stage boundary");
    }
    // Another extension may have expanded the tool result after queue().
    if (active.tokens > intent.exchangeBudget) {
      this.reject("Insufficient net saving after maintenance exchange");
      return;
    }
    if (!state.releaseShadow) {
      this.reject("Unavailable session archive");
      return;
    }
    return { intent, groups, active };
  }

  finishCommit(event, { intent, groups, active }) {
    // The completed, solitary tool exchange anchors the correction at the tail.
    // Never change its source summary or leave an orphaned result on the wire.
    const correction = intent.plans[0];
    if (correction.correction) {
      if (event.entries.some(e => active.ids.includes(e.targetId))) throw Error("Stale correction anchor");
      correction.ids = active.ids;
      correction.groupIds = [active.id];
      Object.assign(correction.observation, {
        kind: "append", pool: "active", removedTokens: active.tokens, removedSummaryTokens: 0, removedSummaryCount: 0,
      });
    }
    const output = event.message?.usage?.output;
    if (output > 0) {
      const total = intent.plans.reduce((sum, p) => sum + p.observation.summaryTokens, 0);
      for (const { observation } of intent.plans) {
        if (!observation.summaryTokens) continue;
        observation.compactionOutputTokens = Math.max(1, Math.round(output * observation.summaryTokens / total));
      }
    }
    const drafts = foldDrafts(intent.plans, groups);
    this.proposed = { plans: intent.plans, callId: intent.callId, exchangeTokens: active.tokens };
    return { entries: [...event.entries, ...drafts] };
  }
}

// The request and the remainder of the calculation are plain snapshot data.
// A synchronous store result resumes this exact boundary, without configure().
function evaluate(event, items, isTurn, { state, ctx, log }) {
  if (event.entries.some((entry) => entry.type === "compaction")) return { reason: "proposed_compaction" };
  const usage = Object.hasOwn(event, "l2Usage") ? event.l2Usage : event.usage;
  if (!items.length) return { reason: "empty_projection" };
  if (!usage || !Number.isFinite(usage.tokens) || !Number.isFinite(usage.contextWindow)) return { reason: "usage_unknown" };
  const startTokens = ctx.config.l2.startTokens;
  if (usage.tokens < startTokens) return { reason: "below_start", usage, startTokens };
  const compacted = projectionHasCompaction(event.contextEntries, items);
  if (compacted && !items.some(({ message }) => message.role === "user")) {
    return { reason: "compacted_no_user", usage, startTokens };
  }
  if (isTurn && state.skipAfterCompact) {
    state.skipAfterCompact = false;
    return { reason: "after_compact", usage, startTokens };
  }
  const excluded = new Set([...state.exclusion.excluded, ...state.unread]);
  for (const entry of event.entries) {
    if (entry.type === "context_edit") excluded.add(entry.targetId);
  }
  const { pressureTokens, guardUserSpans, requireBackup } = ctx.config.l2;
  const { recallEnabled } = ctx.config;
  const candidates = selectCuts(items, {
    totalTokens: usage.tokens, contextWindow: usage.contextWindow, startTokens, guardUserSpans,
    bigGate: Infinity, compacted, excluded,
  }, ctx);
  const persisted = state.persisted;
  if (!ctx.pinned && candidates.length) {
    log({ event: "shadow", result: "unavailable", reason: persisted ? "session_not_pinned" : "session_not_persisted" });
  }
  const result = { usage, startTokens, pressureTokens, guardUserSpans, candidates: candidates.length };
  const plan = planCuts(items, candidates, {
    isTurn, usage, pressureTokens, releaseShadow: ctx.pinned, requireBackup, recallEnabled,
  }, ctx);
  if (plan.reason) return { ...result, ...plan };
  const { planned, preflight, maxRewriteRatio, quote } = plan;
  return { items, result, planned, preflight, maxRewriteRatio, requireBackup, recallEnabled,
    quote: quote && { ...quote, tails: [...quote.tails] } };
}

function finishCuts({ items, result, planned, preflight, maxRewriteRatio, requireBackup, recallEnabled, quote },
  results, { state, ctx, request }) {
  let wroteBackup = false;
  const excluded = new Set(state.exclusion.excluded);
  const backups = planned.map((cut, index) => {
    const backup = results[index] ?? { status: "unavailable" };
    if (backup.status === "stored") wroteBackup = true;
    if (backup.status === "mismatch") excluded.add(cut.targetId);
    if (requireBackup && backup.status === "full") return { status: "unavailable" };
    return backup;
  });
  state.exclusion.excluded = [...excluded];
  const accepted = applyShadowGate(planned, backups, requireBackup).flatMap((cut) => {
    const finished = !preflight && cut.backup.path ? renderCut(cut, cut.backup.path, { recallEnabled }, ctx) : cut;
    return finished ? [finished] : [];
  });
  if (wroteBackup) request("op", "prune", { turnIndex: state.turnIndex });
  if (!accepted.length) return { ...result, reason: "evaluated" };
  const cost = quote && accepted.length === planned.length
    ? { ...quote, tails: new Map(quote.tails) } : batchCost(items, accepted, maxRewriteRatio);
  return { ...result, ...cost, accepted: cost.reason === "cache_rewrite" ? [] : accepted };
}

function proposeCuts(kind, started, result, { ctx, state, penro, log, emit }) {
  const { reason, usage, startTokens, pressureTokens, guardUserSpans, candidates = 0, accepted = [],
    tails, tailTokens, netSaved, rewriteTokens, maxRewriteRatio } = result;
  log({
    event: kind, result: reason, reason, tokens: usage?.tokens ?? null, contextWindow: usage?.contextWindow ?? null,
    startTokens: startTokens ?? null, pressureTokens: Number.isFinite(pressureTokens) ? pressureTokens : null,
    guardUserSpans: guardUserSpans ?? null, candidates, accepted: accepted.length, tailTokens, netSaved, rewriteTokens, maxRewriteRatio,
    elapsedMs: ctx.clock.now() - started,
  });
  if (!accepted.length) return;

  for (const cut of accepted) {
    log({
      event: "cut", result: "proposed", boundary: kind, targetId: cut.targetId, toolName: cut.toolName,
      originalTokens: cut.tokens, cardTokens: cut.cardTokens, backup: cut.backup.status, tailTokens: tails.get(cut.index),
    });
  }
  penro.invalidateProjection();
  penro.proposed = { cuts: accepted.map(({ targetId, cardText, tokens, cardTokens }) =>
    ({ targetId, cardText, tokens, cardTokens })) };
  // P1 mirrors the old pending target list. reconcile() confirms actual savings
  // independently, on the first projection with the exact expected text.
  state.effectLedger = accepted.map(({ targetId, cardText, replacementContent }) => {
    const payloadHash = ctx.hash(cardText);
    const idempotencyKey = "cut:" + targetId + ":" + payloadHash.slice(0, 16);
    const expect = { cardText };
    const effect = hostEffect(ctx, "context_edit", { targetId, replacement: { content: replacementContent } },
      { idempotencyKey, expect });
    emit(effect);
    const { missed } = state.exclusion;
    return { id: effect.id, kind: "l2_cut", idempotencyKey, targetId, payloadHash, expect,
      firstProposedAt: { turnIndex: state.turnIndex, step: penro.steps },
      attempts: Object.hasOwn(missed, targetId) ? missed[targetId] : 0, status: "proposed" };
  });
}

function boundary(event, frame) {
  const { kind } = event;
  const { state, ctx, log, request, penro, model } = frame;
  const config = ctx.config;
  const hybrid = config.ingressOffload || config.stageFold;
  if (state.owner) return;
  if (kind === "turn") penro.recordUsage(event.message);
  if (sessionPaused(state)) {
    if (kind === "turn") state.unread = [...(event.toolResultEntryIds ?? [])];
    return;
  }
  if (state.awaitLocalTurn && kind !== "turn") return;
  if (state.unsupported) return;
  if (Number.isInteger(event?.turnIndex)) state.turnIndex = event.turnIndex;
  const isTurn = kind === "turn";
  const projection = event.contextEntries;
  if (!Array.isArray(event?.entries) || !Array.isArray(projection)
    || (isTurn && !Array.isArray(event.toolResultEntryIds))) {
    state.unsupported = true;
    log({ event: "unsupported_host", reason: "missing_boundary_fields", boundary: kind });
    return;
  }

  const items = itemsFromProjection(projection);
  const byId = new Map();
  for (const item of items) {
    let list = byId.get(item.sourceId);
    if (!list) {
      list = [];
      byId.set(item.sourceId, list);
    }
    list.push(item.message);
  }
  if (isTurn && event.toolResultEntryIds.some((id) => !projection.some((entry) => (entry.sourceEntry?.id || entry.sourceId) === id))) {
    log({ event: "shape_mismatch", reason: "tool_result_not_projected", boundary: kind });
    return;
  }
  const turnSkipReason = isTurn
    ? (event.outcome && event.outcome !== "completed" ? `outcome_${event.outcome}`
      : event.message?.stopReason === "length" ? "stop_length" : undefined)
    : undefined;
  if (isTurn) {
    state.unread = turnSkipReason
      ? [...new Set([...state.unread.filter((id) => byId.has(id)), ...event.toolResultEntryIds])]
      : [...event.toolResultEntryIds];
    state.awaitLocalTurn = false;
  }
  const missed = new Map(Object.entries(state.exclusion.missed));
  const excluded = new Set(state.exclusion.excluded);
  for (const { targetId } of state.effectLedger) {
    const messages = byId.get(targetId);
    if (messages?.some((message) => message?.role === "toolResult" && isCard(message.content))) {
      missed.delete(targetId);
      continue;
    }
    const attempts = (missed.get(targetId) ?? 0) + 1;
    missed.set(targetId, attempts);
    if (attempts >= 3) excluded.add(targetId);
    log({ event: "edit_not_applied", targetId, attempts, blacklisted: attempts >= 3 });
  }
  state.exclusion = { missed: Object.fromEntries(missed), excluded: [...excluded] };
  state.effectLedger = [];
  // The projection confirms earlier edits even if this boundary stops early.
  penro.reconcile(items);

  if (isTurn) {
    if (turnSkipReason) {
      penro.invalidate();
      log({ event: "turn", result: "skip", reason: turnSkipReason });
      return;
    }
  } else if (event.outcome === "aborted") {
    return;
  }

  if (isTurn && hybrid) {
    const results = event.toolResults ?? event.toolResultEntryIds.flatMap(id => byId.get(id) ?? []);
    penro.observe(event.message, results, ctx.paths.vaultDir, event.messageEntryId);
  }
  const guard = protectedReason(penro, config, model, [...items.map(item => item.message), event.message]);
  state.appendOnly = guard || undefined;
  if (guard) {
    penro?.invalidate();
    log({ event: "append_only", reason: guard });
    return;
  }
  if (isTurn && penro.intent) {
    const commit = penro.commit(event, items, { releaseShadow: ctx.pinned });
    if (!commit) return;
    const records = commit.intent.plans.map(({ target, checksum }) => ({ targetId: target, checksum }));
    request("verify", "archive_verify", { records }, { event, commit });
    return;
  }
  if (!config.localCut) return;
  const started = ctx.clock.now();
  const plan = evaluate(event, items, isTurn, frame);
  if (plan.reason) return proposeCuts(kind, started, plan, frame);
  if (!ctx.pinned) return proposeCuts(kind, started, finishCuts(plan, [], frame), frame);
  request("l2", "archive_put_many", { batch: "l2", records: plan.planned, turnIndex: state.turnIndex, deferPrune: true },
    { kind, started, plan });
}

// The Pi adapter formats status/help and clears individual widgets. Writes
// keep the in-memory preference even when persistence is unavailable.
export function applyCommand(snapshot, cmd, value) {
  if (snapshot.owner) return;
  if ((cmd === "statusbar" || cmd === "status-bar") && ["on", "off"].includes(value)) {
    return { changes: { statusbar: value === "on" }, message: "Live Compact statusbar " + value };
  }
  if ((cmd === "panel" || cmd === "widget") && ["on", "off"].includes(value)) {
    return { changes: { panel: value === "on" }, message: "Live Compact panel " + value };
  }
  if (cmd === "preset" && ["latest", "paper-v1", "experimental", "vnext"].includes(value)) {
    const preset = resolvePreset(value);
    return { changes: { preset }, message: "Live Compact preset " + preset };
  }
  if (value !== undefined) return;
  if (cmd === "disable" || cmd === "enable") {
    const enabled = cmd === "enable";
    return { changes: { enabled }, message: "Live Compact " + (enabled ? "enabled" : "disabled") +
      (snapshot.frozen ? " (frozen)" : "") };
  }
  if (cmd === "freeze" || cmd === "unfreeze") {
    const frozen = cmd === "freeze";
    return { changes: { frozen }, message: "Live Compact " + (frozen ? "frozen" : "unfrozen") };
  }
}

function command(event, frame) {
  const { state, penro, request, ui, notify, inputs } = frame;
  const update = applyCommand(state, event.cmd, event.value);
  if (!update) {
    ui();
    notify({ cmd: event.cmd, value: event.value });
    return;
  }
  const { changes, message } = update;
  Object.assign(state, changes);
  if ("preset" in changes) {
    penro.setPreset(state.preset);
    refreshDerived(penro, event.presetInputs ?? inputs);
  } else if ("enabled" in changes || "frozen" in changes) {
    penro.invalidate();
    penro.prepared = undefined;
    penro.lastRead.clear();
    state.effectLedger = [];
  }
  const { preset, frozen, enabled, statusbar, panel } = state;
  if (event.persisted ?? state.persisted) {
    request("op", "prefs_write", { prefs: { preset, frozen, enabled, statusbar, panel } }, { message });
  } else {
    ui();
    notify({ message: message + " (memory only)" });
  }
}

function resumeStore(event, frame) {
  const { state, ctx, penro, log, decision, ui, notify, emit } = frame;
  const index = state.pendingStoreOps.findIndex(op => op.requestId === event.requestId);
  if (index < 0) return;
  const { batch, storeOp, effectContext } = state.pendingStoreOps[index];
  const expected = batch === "op" ? "store_op_result" : batch === "verify" ? "store_verify_result" : "store_put_result";
  if (event.type !== expected) return;
  state.pendingStoreOps.splice(index, 1);
  if (event.ok === false) {
    decision.errorClass = "storage";
    decision.reasonCode = event.reason ?? "storage_error";
  }
  switch (batch) {
    case "op":
      if (storeOp.kind === "prefs_write") {
        ui();
        notify({ message: effectContext.message + (event.ok ? "" : " (memory only)") });
      }
      return;
    case "l1": {
      const backup = event.results[0];
      if (backup?.status === "stored") {
        const { log: entry, replacement } = effectContext;
        penro.recordOffload(entry.target, entry.savedTokens, backup.path);
        log(entry);
        emit(hostEffect(ctx, "replace_tool_result", replacement));
      }
      ui();
      return;
    }
    case "l2": {
      const { kind, started, plan } = effectContext;
      frame.boundary = kind;
      proposeCuts(kind, started, finishCuts(plan, event.results, frame), frame);
      return;
    }
    case "l3": {
      const { intent, anchor, receipt } = effectContext;
      if (!storeOp.payload.records.every((_, i) => event.results[i]?.status === "stored")) {
        decision.throw = "Shadow backup is full or unavailable";
        decision.errorClass = "storage";
        penro.rejectAttempt(decision.throw, anchor);
        return;
      }
      penro.intent = intent;
      penro.grant = undefined;
      decision.receipt = receipt;
      return;
    }
    case "verify": {
      const { event: original, commit } = effectContext;
      frame.boundary = original.kind;
      if (!event.ok) {
        penro.reject("Unavailable session archive");
        return;
      }
      const { entries } = penro.finishCommit(original, commit);
      const { plans, callId } = commit.intent;
      let i = original.entries.length;
      for (const plan of plans) {
        const expect = { summaryText: plan.summary, goneIds: plan.summary === null ? plan.ids : plan.ids.slice(1) };
        const idempotencyKey = "fold:" + callId + ":" + ctx.hash(plan.summary ?? "").slice(0, 16);
        for (const targetId of plan.ids) {
          const { replacement } = entries[i++];
          emit(hostEffect(ctx, "context_edit", { targetId, replacement }, { idempotencyKey, expect }));
        }
      }
    }
  }
}

function ownership(owner, frame) {
  const { state, penro, log, ui } = frame;
  if (state.owner === owner) return;
  log({ event: "ownership", owner: owner === "penro-loop" || state.unsafeFork ? owner : owner ? "billion" : "live_compact",
    reason: owner ?? "peer_absent" });
  if (owner) {
    ui(true);
    penro.invalidate();
    penro.prepared = undefined;
    penro.proposed = undefined;
    penro.receipts.clear();
    state.effectLedger = [];
    state.awaitLocalTurn = true;
  }
  state.owner = owner;
}

function refreshDerived(penro, { model, usage, hostSettings }) {
  penro.configure({ model, settings: hostSettings, getContextUsage: () => usage }, hostSettings);
}

// Match the old controller() call sites. In particular, a continuation must
// not consume another host usage reading, nor invalidate a pending write.
function needsRefresh(event, state, config) {
  switch (event.type) {
    case "model_changed": case "command": case "compact":
    case "agent_settled": case "boundary": case "recall_used":
      return !state.owner;
    case "before_compact":
      return event.reason === "threshold" && config.stageFold && !state.owner;
    case "user_turn_start": case "tool_result": case "context_build":
      return !state.owner && !sessionPaused(state);
    case "tool_call_fold":
      return true;
    default:
      return false;
  }
}

function handle(event, frame) {
  const { ctx, state, inputs, model, log, ui, emit, penro, request, decision } = frame;
  const { config } = ctx;
  if (needsRefresh(event, state, config)) refreshDerived(penro, inputs);
  switch (event.type) {
    case "session_start": {
      if (event.forked) log({ event: "fork", isolated: event.isolated });
      ownership(state.unsafeFork ? "ambiguous_fork" : event.owner ?? null, frame);
      if (state.persisted && !state.unsafeFork) request("op", "self_check", {});
      if (!state.owner) ui();
      return;
    }
    case "session_shutdown":
      ui(true);
      return;
    case "owner_changed":
      ownership(state.unsafeFork ? "ambiguous_fork" : event.owner ?? null, frame);
      return;
    case "model_changed":
      state.appendOnly = undefined;
      if (!state.owner) ui();
      return;
    case "command":
      return command(event, frame);
    case "user_turn_start":
      if (!state.owner && !sessionPaused(state)) penro.onUserTurn();
      return;
    case "tool_result": {
      if (state.owner || sessionPaused(state)) return;
      const result = planIngress(event, ctx, { ...state, releaseShadow: ctx.pinned }, penro, config, () => {
        if (penro.prepared && penro.prepared.route !== penro.route) return false;
        return protectedReason(penro, config, model, event.projectionMessages ?? []);
      });
      if (!result) return ui();
      const { archive, ...continuation } = result;
      request("l1", "archive_put_many", { batch: "l1", records: [archive] }, continuation);
      return;
    }
    case "store_put_result": case "store_verify_result": case "store_op_result":
      return resumeStore(event, frame);
    case "context_build": {
      if (state.owner || sessionPaused(state)) return;
      const { items } = event;
      penro.reconcile(items);
      const projected = appendOnlyReason(config.appendOnlyGuard, model, items.map(item => item.message));
      const guard = projected ? undefined : appendOnlyReason(config.appendOnlyGuard, model, event.messages);
      penro.prepared = { route: penro.route, guard };
      state.appendOnly = projected || guard || undefined;
      if (!config.stageFold) return;
      if (!ctx.pinned || projected || guard) {
        penro.invalidate();
        ui();
        return;
      }
      const notice = penro.notice(items);
      ui();
      if (notice) emit(hostEffect(ctx, "append_message", { role: "user", content: notice, timestamp: ctx.clock.now() }));
      return;
    }
    case "tool_call_fold": {
      const paused = state.unsafeFork ? "Ambiguous session fork" :
        state.owner ? (state.owner === "penro-loop" ? "Penro Loop" : "Billion Context") + " owns this session" :
        state.enabled === false ? "Live Compact is disabled for this session" :
        state.frozen ? "Live Compact is frozen" : undefined;
      const guarded = protectedReason(penro, config, model, event.items.map(item => item.message));
      if (paused || guarded) penro.invalidate();
      if (!config.stageFold) decision.throw = "Stage fold disabled";
      else if (paused || guarded) decision.throw = paused ?? "Append-only reasoning guard";
      else {
        const { records, ...continuation } = penro.queue(event.callId, event.changes, event.items, { releaseShadow: ctx.pinned });
        request("l3", "archive_put_many", { batch: "l3", records }, continuation);
      }
      return;
    }
    case "tool_call_failed":
      if (penro.grant) penro.rejectAttempt("Invalid fold arguments", event.anchor);
      return;
    case "boundary":
      return boundary(event, frame);
    case "agent_settled":
      if (state.owner || sessionPaused(state)) return;
      if (penro.proposed && event.entries) penro.reconcile(itemsFromProjection(event.entries));
      ui();
      return;
    case "before_compact":
      if (event.reason !== "threshold" || !config.stageFold || state.owner || sessionPaused(state)) return;
      if (event.items.length) penro.reconcile(event.items);
      if (!event.messages.length || protectedReason(penro, config, model, event.messages)) return;
      if (shouldCancelCompaction(event, penro)) {
        log({ event: "defer_threshold" });
        decision.reasonCode = "assumed_cancelled";
        emit(hostEffect(ctx, "cancel_compaction", {}));
      }
      return;
    case "compact":
      if (state.owner) return;
      penro.onNativeCompacted();
      state.skipAfterCompact = true;
      state.appendOnly = undefined;
      ui();
      log({ event: "compact", reason: event.reason || "unknown", willRetry: event.willRetry === true });
      return;
    case "compact_failed":
      log({ event: "compact_failed", reason: event.reason || "unknown", aborted: event.aborted === true,
        willRetry: event.willRetry === true, error: safeSliceStart(String(event.errorMessage || ""), 500) });
      return;
    case "recall_used":
      if (!state.owner && !sessionPaused(state)) penro.recordRecall(event.target, event.source);
  }
}

function failure(error, event, { log, penro, boundary, decision }) {
  if (event.type === "tool_call_fold") {
    decision.throw = error.message;
    return;
  }
  decision.errorClass = "internal";
  decision.reasonCode = error.message === "Stale stage boundary" ? "stale_boundary" :
    error.message === "Stale correction anchor" ? "stale_correction_anchor" : "internal";
  if (event.type === "context_build") penro.invalidate();
  const name = { context_build: "notice_failed", before_compact: "threshold_check_failed", tool_result: "ingress_failed" };
  log({ event: name[event.type] ?? "error", ...(boundary ? { boundary } : {}),
    error: error.code || error.name || "unknown", errorClass: "internal" });
}

/**
 * @param {import("./state.js").SessionSnapshot|undefined} snapshot
 * @param {import("../protocol.js").HostEvent} event
 * @param {import("../protocol.js").ReducerContext} ctx
 */
export function reduce(snapshot, event, ctx) {
  const inputs = { ...ctx.derived, ...event };
  const state = event.type === "session_start" || !snapshot ? createSnapshot(inputs, ctx) : cloneSnapshot(snapshot);
  const effects = [];
  const decision = { event: event.type, engine: "core", reasonCode: event.type, errorClass: null, elapsedMs: 0 };
  const emit = effect => { effects.push(effect); };
  const log = entry => {
    if (entry.reason) decision.reasonCode = entry.reason;
    if (entry.event === "unsupported_host" || entry.event === "shape_mismatch") decision.errorClass = "contract";
    emit(signal(ctx, "log", { turnIndex: state.turnIndex, ...entry }));
  };
  const ui = (clear = false) => emit(signal(ctx, "ui_refresh", { clear }));
  const notify = payload => emit(signal(ctx, "notify", payload));
  const request = (batch, kind, payload, effectContext = {}) => {
    const op = storeOp(ctx, kind, payload);
    state.pendingStoreOps.push({ requestId: op.id, batch, storeOp: op, effectContext });
    emit(op);
  };
  const penro = new Session(state, ctx, log);
  const frame = { ctx, state, inputs, model: inputs.model, penro, decision, emit, request, log, ui, notify,
    boundary: event.type === "boundary" ? event.kind : undefined };
  try {
    handle(event, frame);
  } catch (error) {
    failure(error, event, frame);
  }
  // Match boundary's finally block once, after put/verify has returned.
  if (frame.boundary && !state.pendingStoreOps.some(op => op.batch === "l2" || op.batch === "verify")) ui();
  const next = event.type === "session_shutdown" ? undefined : penro.finish();
  Object.assign(decision, {
    step: penro.steps, turnIndex: state.turnIndex, decision: penro.decision ?? null,
    level: decision.errorClass ? "error" : "info",
    effects: effects.map(({ id, kind }) => ({ id, kind, status: "proposed" })),
  });
  emit(signal(ctx, "trace", decision));
  return { snapshot: next, effects, decision };
}

export function replay(events, config, ctx) {
  let snapshot;
  return events.map(event => {
    const result = reduce(snapshot, event, { ...ctx, config });
    snapshot = result.snapshot;
    return result;
  });
}

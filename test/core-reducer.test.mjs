import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { posix } from "node:path";
import test from "node:test";
import { resolveL2Config } from "../src/app/config.js";
import { CARD_HEADER, itemsFromProjection } from "../src/core/model/messages.js";
import { reduce, replay } from "../src/core/policy/reducer.js";
import {
  LEGACY_FIELDS, assertSnapshot, createSnapshot, decodeGrant, deserializeSnapshot, encodeGrant,
  restorePolicy, serializeSnapshot, snapshotPolicy,
} from "../src/core/policy/state.js";
import { settings } from "../src/penro-route.js";
import { sha256 } from "../src/shadow.mjs";

const uuid = "d41d8cd9-8f00-4204-a980-0998ecf8427e";
const model = { provider: "openai", api: "openai-completions", id: "glm-5.3-flash", contextWindow: 200000 };
const usage = { tokens: 75000, contextWindow: 200000 };
const paths = {
  ...posix, posix, tmpDir: "/tmp", shadowPath: "/shadow", vaultDir: "/shadow/vault",
  archivePathFor: id => "/shadow/vault/" + id + ".txt",
};

function context(host = {}) {
  const { env = {} } = host;
  const derived = { model: host.model ?? model, hostSettings: {}, usage: host.usage ?? usage };
  const { tokens: totalTokens, contextWindow } = derived.usage;
  const l2 = resolveL2Config(env, { totalTokens, contextWindow, persisted: true });
  let id = 0;
  return {
    config: { ...settings(env), recallEnabled: false, l2 }, paths, derived, pinned: true,
    byteLength: Buffer.byteLength, hash: sha256, clock: { now: () => 1700000000000 },
    ids: { next: kind => kind + ++id, uuid: () => uuid },
  };
}

// Run every continuation with the deserialized state, including pending writes.
function step(snapshot, event, ctx) {
  const before = structuredClone({ snapshot, event });
  const result = reduce(snapshot, event, ctx);
  assert.deepEqual({ snapshot, event }, before);
  if (result.snapshot == null) {
    assert.equal(event.type, "session_shutdown");
    return result;
  }
  assert.notEqual(result.snapshot, snapshot);
  const restored = deserializeSnapshot(serializeSnapshot(result.snapshot));
  assert.deepEqual(restored, result.snapshot);
  return { ...result, snapshot: restored };
}

const effects = (result, kind) => result.effects.filter(e => e.kind === kind);
function one(result, kind) {
  const matches = effects(result, kind);
  assert.equal(matches.length, 1, "expected one " + kind + ", got " + result.effects.map(e => e.kind));
  return matches[0];
}

function start(ctx, overrides = {}) {
  return step(undefined, {
    type: "session_start", sessionId: "session", persisted: true, forked: false, isolated: false,
    unsafeFork: false, hasShadowSession: false, capabilities: { context: true }, prefs: {},
    ...ctx.derived, ...overrides,
  }, ctx);
}

function opResult(result, kind, ok, ctx) {
  const requestId = one(result, kind).id;
  const next = step(result.snapshot, { type: "store_op_result", requestId, ok }, ctx);
  assert.ok(!next.snapshot.pendingStoreOps.some(op => op.requestId === requestId));
  return next;
}

function ready(ctx) {
  return opResult(start(ctx), "self_check", true, ctx).snapshot;
}

function putResult(result, status, ctx) {
  const { id: requestId, payload } = one(result, "archive_put_many");
  assert.ok(result.snapshot.pendingStoreOps.some(op => op.requestId === requestId));
  const results = payload.records.map(({ targetId }) => ({
    targetId, status, path: ["stored", "exists"].includes(status) ? paths.archivePathFor(targetId) : undefined,
  }));
  const next = step(result.snapshot, { type: "store_put_result", requestId, results }, ctx);
  assert.ok(!next.snapshot.pendingStoreOps.some(op => op.requestId === requestId));
  return next;
}

test("SessionSnapshot covers the legacy field lists and preserves ordered data and non-JSON values", () => {
  const s = createSnapshot();
  for (const [name, fields] of Object.entries(LEGACY_FIELDS)) {
    assert.deepEqual(Object.keys(name === "snapshot" ? s : s[name]).sort(), [...fields].sort(), name);
  }
  assert.equal(Object.keys(s.policy).length, 11);
  assert.equal(Object.keys(s.estimators).length, 19);
  assert.equal(Object.keys(s.stats).length, 10);
  assert.throws(() => assertSnapshot({ ...s, stats: { ...s.stats, missed: 0 } }), TypeError);
  const deltas = [...s.estimators.deltas];
  const controller = restorePolicy(s, () => {});
  controller.est.deltas.push(123);
  assert.deepEqual(snapshotPolicy(controller).estimators.deltas, [...deltas, 123]);
  assert.deepEqual(s.estimators.deltas, deltas);
  const grant = { spans: new Map([["b", 2], ["a", 1]]), blocks: new Map([["x", ["undefined"]]]) };
  s.grant = encodeGrant(grant);
  s.intent = { exchangeBudget: Infinity, plans: [{ extra: undefined }] };
  s.exclusion.missed = { ["__proto__"]: 2 };
  const restored = deserializeSnapshot(serializeSnapshot(s));
  assert.deepEqual(restored, s);
  assert.deepEqual([...decodeGrant(restored.grant).spans], [...grant.spans]);
  assert.deepEqual(decodeGrant(restored.grant).blocks, grant.blocks);
});

test("session_start respects persistence and fork isolation, session_shutdown clears the UI", () => {
  const ctx = context();
  const prefs = { preset: "experimental", frozen: true, enabled: false, statusbar: false, panel: true };
  const result = start(ctx, { prefs });
  for (const [key, value] of Object.entries(prefs)) assert.equal(result.snapshot[key], value);
  assert.deepEqual(result.snapshot.capabilities, { context: true });
  one(result, "self_check");
  one(result, "ui_refresh");
  for (const flags of [{ persisted: false }, { forked: true, unsafeFork: true }]) {
    const ignored = start(ctx, { prefs, ...flags }).snapshot;
    assert.equal(ignored.preset, "latest");
    assert.equal(ignored.frozen, false);
    assert.equal(ignored.enabled, undefined);
    assert.equal(ignored.panel, undefined);
    assert.equal(ignored.statusbar, undefined);
  }
  const end = step(result.snapshot, { type: "session_shutdown" }, ctx);
  assert.equal(one(end, "ui_refresh").payload.clear, true);
});

test("owner_changed clears live drafts on handoff only, retaining unread and exclusion history", () => {
  const ctx = context();
  const s = ready(ctx);
  Object.assign(s, {
    grant: { spans: [], blocks: [] }, prepared: { route: s.route }, proposed: { cuts: [] },
    intent: {}, followUp: null, receipts: ["receipt"], unread: ["new"],
    exclusion: { excluded: ["old"], missed: { old: 3 } },
  });
  const handed = step(s, { type: "owner_changed", owner: "penro-loop" }, ctx);
  assert.equal(one(handed, "ui_refresh").payload.clear, true);
  for (const key of ["grant", "intent", "prepared", "proposed"]) assert.equal(handed.snapshot[key], null);
  assert.deepEqual(handed.snapshot.receipts, []);
  assert.deepEqual(handed.snapshot.unread, s.unread);
  assert.deepEqual(handed.snapshot.exclusion, s.exclusion);
  assert.equal(handed.snapshot.awaitLocalTurn, true);
  const returned = step({ ...handed.snapshot, receipts: ["kept"] }, { type: "owner_changed", owner: null }, ctx);
  assert.deepEqual(returned.snapshot.receipts, ["kept"]);
  assert.equal(returned.snapshot.awaitLocalTurn, true);
});

test("model_changed compares route values, refreshes prices and preserves peak across smaller readings", () => {
  const ctx = context();
  const s = { ...ready(ctx), appendOnly: "forced", lastRequest: { step: 0, key: "same" } };
  const same = step(s, { type: "model_changed", ...structuredClone(ctx.derived) }, ctx).snapshot;
  assert.deepEqual(same.lastRequest, s.lastRequest);
  assert.equal(same.appendOnly, undefined);
  const changed = step(same, {
    type: "model_changed", model: { ...model, id: "new", cost: { input: 4, cacheWrite: 5 } },
    usage: { tokens: 1200, contextWindow: 128000 }, hostSettings: { compaction: { reserveTokens: 4000 } },
  }, ctx).snapshot;
  assert.equal(changed.lastRequest, null);
  assert.equal(changed.window, 128000);
  assert.equal(changed.reserve, 4000);
  assert.equal(changed.pricing.cacheWriteMultiplier, 1.25);
  assert.equal(changed.latest, 1200);
  assert.equal(changed.stats.peak, usage.tokens);
});

test("command stores preferences and reports a failed write without rolling back memory", () => {
  const ctx = context();
  const result = step(ready(ctx), { type: "command", cmd: "statusbar", value: "off", persisted: true }, ctx);
  const failed = opResult(result, "prefs_write", false, ctx);
  assert.equal(failed.snapshot.statusbar, false);
  assert.equal(one(failed, "notify").payload.message, "Live Compact statusbar off (memory only)");
});

test("user_turn_start resets per-turn state without erasing the rejection history", () => {
  const ctx = context();
  const s = ready(ctx);
  s.prepared = { route: s.route };
  s.rejection = { strikes: 2, consecutive: 3, cooldown: 8, paused: true };
  s.offloadTrials.lastRead = [["/file", 1]];
  s.offloadTrials.recalledThisTurn = ["a"];
  const next = step(s, { type: "user_turn_start" }, ctx).snapshot;
  assert.equal(next.prepared, null);
  assert.equal(next.reviewSummary, true);
  assert.deepEqual(next.offloadTrials.lastRead, []);
  assert.deepEqual(next.offloadTrials.recalledThisTurn, []);
  assert.deepEqual(next.rejection, { strikes: 0, consecutive: 3, cooldown: 8, paused: false });
});

test("tool_result waits for stored before preview and accounting, recall_used resolves a trial once", () => {
  const ctx = context();
  const writing = step(ready(ctx), {
    type: "tool_result", toolName: "read", toolCallId: "id", isError: false, touchesVault: false,
    content: [{ type: "text", text: "a".repeat(48001) }], input: {}, projectionMessages: [],
  }, ctx);
  assert.equal(writing.snapshot.stats.offloads, 0);
  assert.deepEqual(effects(writing, "replace_tool_result"), []);
  for (const status of ["exists", "mismatch", "full", "unavailable"]) {
    const failed = putResult(writing, status, ctx);
    assert.deepEqual(effects(failed, "replace_tool_result"), []);
    assert.equal(failed.snapshot.stats.saved, 0);
    assert.deepEqual(failed.snapshot.offloadTrials.pending, []);
  }
  const stored = putResult(writing, "stored", ctx);
  assert.match(one(stored, "replace_tool_result").payload.content[0].text, /\[shadow:ingress:id\]\n\[Live Compact ingress preview: .*\]$/);
  assert.equal(stored.snapshot.stats.offloads, 1);
  assert.ok(stored.snapshot.stats.saved > 0);
  const recall = { type: "recall_used", target: "ingress:id#L1", source: "ingress:id" };
  const first = step(stored.snapshot, recall, ctx);
  assert.equal(first.snapshot.stats.reread, 1);
  assert.deepEqual(first.snapshot.offloadTrials.pending, []);
  assert.equal(step(first.snapshot, recall, ctx).snapshot.stats.reread, 1);
});

function l2Context(env = {}) {
  return context({ env: {
    PI_LIVE_COMPACT_KEEP_ROUNDS: "0", PI_LIVE_COMPACT_START: "20000",
    PI_LIVE_COMPACT_GUARD_USER_SPANS: "0", PI_LIVE_COMPACT_MAX_REWRITE_RATIO: "0", ...env,
  } });
}

function projection(text = "a".repeat(12000)) {
  return [
    { sourceId: "call", messages: [{ role: "assistant", content: [{ type: "toolCall", id: "a", name: "bash", arguments: {} }] }] },
    { sourceId: "out", messages: [{ role: "toolResult", toolCallId: "a", toolName: "bash", content: [{ type: "text", text }] }] },
    { sourceId: "new", messages: [{ role: "user", content: "now" }] },
  ];
}

function boundary(ctx, extra = {}) {
  return {
    type: "boundary", kind: "turn", turnIndex: 1, entries: [], messageEntryId: "end",
    toolResultEntryIds: [], toolResults: [], message: { role: "assistant", content: [] },
    outcome: "completed", contextEntries: projection(), ...ctx.derived, ...extra,
  };
}

function build(ctx, entries) {
  const items = itemsFromProjection(entries);
  return { type: "context_build", items, messages: items.map(item => item.message), ...ctx.derived };
}

test("replay reproduces the snapshots, effects and decisions across synchronous store events", () => {
  const ctx = l2Context();
  const events = [], expected = [];
  function dispatch(event) {
    events.push(event);
    const result = step(expected.at(-1)?.snapshot, event, ctx);
    expected.push(result);
    return result;
  }
  const started = dispatch({ type: "session_start", sessionId: "replay", persisted: true, ...ctx.derived });
  dispatch({ type: "store_op_result", requestId: one(started, "self_check").id, ok: true });
  dispatch({ type: "user_turn_start" });
  const writing = dispatch(boundary(ctx));
  dispatch({
    type: "store_put_result", requestId: one(writing, "archive_put_many").id,
    results: [{ targetId: "out", status: "exists", path: paths.archivePathFor("out") }],
  });
  assert.equal(one(expected.at(-1), "context_edit").payload.targetId, "out");
  const before = structuredClone(events);
  assert.deepEqual(replay(events, ctx.config, l2Context()), expected);
  assert.deepEqual(events, before);
});

test("optional backup can use the unavailable card but never accepts a mismatch", () => {
  const ctx = l2Context({ PI_LIVE_COMPACT_REQUIRE_BACKUP: "0" });
  const s = ready(ctx);
  const writing = step(s, boundary(ctx), ctx);
  const result = putResult(writing, "unavailable", ctx);
  const card = one(result, "context_edit").payload;
  assert.match(card.replacement.content[0].text, /原文未备份、不可取回/);
  assert.deepEqual(effects(result, "prune"), []);
  const mismatch = putResult(writing, "mismatch", ctx);
  assert.deepEqual(effects(mismatch, "context_edit"), []);
  assert.deepEqual(mismatch.snapshot.exclusion.excluded, ["out"]);
  const unpinned = step(s, boundary(ctx), { ...ctx, pinned: false });
  assert.deepEqual(effects(unpinned, "archive_put_many"), []);
  assert.deepEqual(one(unpinned, "context_edit").payload, card);
});

test("L2 preflight round-trips ordered tail costs and defers an expensive rewrite before writing", () => {
  const ctx = l2Context({ PI_LIVE_COMPACT_MAX_REWRITE_RATIO: "8" });
  const s = ready(ctx);
  const entries = projection();
  const second = structuredClone(entries[1]);
  second.sourceId = "out2";
  second.messages[0].toolCallId = "b";
  entries[0].messages[0].content.push({ type: "toolCall", id: "b", name: "bash", arguments: {} });
  entries.splice(2, 0, second);
  const writing = step(s, boundary(ctx, { contextEntries: entries }), ctx);
  const { plan } = writing.snapshot.pendingStoreOps[0].effectContext;
  assert.equal(plan.preflight, true);
  assert.deepEqual(plan.quote.tails, [[2, 1], [1, 1 + plan.planned[1].cardTokens]]);
  const applied = putResult(writing, "exists", ctx);
  const cuts = effects(applied, "log").map(e => e.payload).filter(log => log.event === "cut");
  assert.deepEqual(cuts.map(c => [c.targetId, c.tailTokens]), [["out", plan.quote.tailTokens], ["out2", 1]]);
  assert.deepEqual(effects(applied, "context_edit").map(e => e.payload.targetId), ["out", "out2"]);
  entries.at(-1).messages[0].content = "z".repeat(300000);
  const deferred = step(s, boundary(ctx, { contextEntries: entries }), ctx);
  assert.equal(deferred.decision.reasonCode, "cache_rewrite");
  assert.deepEqual(effects(deferred, "archive_put_many"), []);
});

test("wrong, stale and duplicate continuations cannot consume or recreate store work", () => {
  const ctx = l2Context();
  const writing = step(ready(ctx), boundary(ctx), ctx);
  const requestId = one(writing, "archive_put_many").id;
  const result = { type: "store_put_result", requestId, results: [{ targetId: "out", status: "stored", path: "/backup" }] };
  const applied = step(writing.snapshot, result, ctx);
  one(applied, "context_edit");
  const handoff = step(writing.snapshot, { type: "owner_changed", owner: "penro-loop" }, ctx);
  assert.deepEqual(handoff.snapshot.pendingStoreOps, []);
  for (const [snapshot, event] of [
    [writing.snapshot, { type: "store_verify_result", requestId, ok: true }],
    [writing.snapshot, { ...result, requestId: "unrelated" }],
    [handoff.snapshot, result], [applied.snapshot, result],
  ]) {
    const ignored = step(snapshot, event, ctx);
    assert.deepEqual(ignored.snapshot, snapshot);
    assert.deepEqual(effects(ignored, "context_edit"), []);
    assert.deepEqual(effects(ignored, "prune"), []);
  }
});

test("boundary checks its independent L2 usage and gates edits on backup status", () => {
  const ctx = l2Context();
  const s = ready(ctx);
  const below = step(s, boundary(ctx, { l2Usage: { ...usage, tokens: 10 } }), ctx);
  assert.deepEqual(effects(below, "archive_put_many"), []);
  assert.equal(below.snapshot.latest, usage.tokens);
  const writing = step(s, boundary(ctx), ctx);
  assert.deepEqual(effects(writing, "context_edit"), []);
  for (const status of ["full", "unavailable", "mismatch"]) {
    const failed = putResult(writing, status, ctx);
    assert.deepEqual(effects(failed, "context_edit"), []);
    assert.deepEqual(effects(failed, "prune"), []);
    assert.deepEqual(failed.snapshot.exclusion.excluded, status === "mismatch" ? ["out"] : []);
  }
  const exists = putResult(writing, "exists", ctx);
  assert.equal(one(exists, "context_edit").payload.targetId, "out");
  assert.deepEqual(effects(exists, "prune"), []);
  const stored = putResult(writing, "stored", ctx);
  const edit = one(stored, "context_edit").payload;
  assert.equal(stored.snapshot.stats.saved, 0);
  const pruned = opResult(stored, "prune", true, ctx);
  const entries = projection(edit.replacement.content[0].text);
  const confirmed = step(pruned.snapshot, { type: "agent_settled", entries }, ctx);
  const [cut] = stored.snapshot.proposed.cuts;
  assert.equal(confirmed.snapshot.stats.cuts, 1);
  assert.equal(confirmed.snapshot.stats.saved, cut.tokens - cut.cardTokens);
  assert.equal(step(confirmed.snapshot, { type: "agent_settled", entries }, ctx).snapshot.stats.cuts, 1);
});

test("boundary settle can draft a cut without a turn, but aborted settle cannot", () => {
  const ctx = l2Context();
  const s = ready(ctx);
  const settle = boundary(ctx, { kind: "settle", message: undefined });
  const writing = step(s, settle, ctx);
  const proposed = putResult(writing, "exists", ctx);
  assert.equal(one(proposed, "context_edit").payload.targetId, "out");
  assert.equal(proposed.snapshot.steps, 0);
  assert.deepEqual(effects(step(s, { ...settle, outcome: "aborted" }, ctx), "archive_put_many"), []);
});

test("only boundaries count missed L2 projections, and the third miss excludes the target", () => {
  const ctx = l2Context();
  let s = ready(ctx);
  for (let n = 0; n < 3; n++) {
    const writing = step(s, boundary(ctx), ctx);
    const proposed = putResult(writing, "exists", ctx);
    s = step(proposed.snapshot, n === 0 ? build(ctx, projection()) : { type: "agent_settled", entries: projection() }, ctx).snapshot;
    assert.equal(s.stats.cuts, 0);
    assert.equal(s.exclusion.missed.out ?? 0, n);
    assert.deepEqual(s.exclusion.excluded, []);
  }
  const third = step(s, boundary(ctx), ctx);
  assert.equal(third.snapshot.exclusion.missed.out, 3);
  assert.deepEqual(third.snapshot.exclusion.excluded, ["out"]);
  assert.deepEqual(effects(third, "archive_put_many"), []);
});

test("a different card on the same target settles misses but earns no savings", () => {
  const ctx = l2Context();
  const s = ready(ctx);
  s.exclusion.missed.out = 1;
  const proposed = putResult(step(s, boundary(ctx), ctx), "exists", ctx);
  const other = projection(CARD_HEADER + "\nother");
  const result = step(proposed.snapshot, boundary(ctx, { contextEntries: other }), ctx);
  assert.equal(result.snapshot.stats.cuts, 0);
  assert.equal(result.snapshot.stats.saved, 0);
  assert.deepEqual(result.snapshot.exclusion.missed, {});
});

test("freeze and preset commands clear different pending work", () => {
  const ctx = l2Context();
  const s = putResult(step(ready(ctx), boundary(ctx), ctx), "exists", ctx).snapshot;
  s.prepared = { route: s.route };
  s.offloadTrials.pending = [["ingress:a", { step: 1 }]];
  s.offloadTrials.resolved = [["ingress:b", { step: 1 }]];
  assert.equal(s.effectLedger.length, 1);
  const frozen = step(s, { type: "command", cmd: "freeze", persisted: false }, ctx).snapshot;
  assert.equal(frozen.frozen, true);
  assert.equal(frozen.prepared, null);
  assert.deepEqual(frozen.proposed, s.proposed);
  assert.deepEqual(frozen.offloadTrials.pending, s.offloadTrials.pending);
  assert.deepEqual(frozen.effectLedger, []);
  const preset = step(s, { type: "command", cmd: "preset", value: "paper-v1", persisted: false }, ctx).snapshot;
  assert.equal(preset.preset, "paper-v1");
  assert.equal(preset.proposed, null);
  assert.deepEqual(preset.prepared, s.prepared);
  assert.deepEqual(preset.effectLedger, s.effectLedger);
  assert.deepEqual(preset.offloadTrials.pending, []);
  assert.deepEqual(preset.offloadTrials.resolved, []);
});

test("paused and unsupported boundaries record usage before returning, only pause updates unread", () => {
  const ctx = l2Context();
  const s = ready(ctx);
  const bad = step(s, boundary(ctx, { entries: undefined }), ctx);
  assert.equal(bad.snapshot.unsupported, true);
  const event = boundary(ctx, {
    message: { role: "assistant", content: [], usage: { input: 10, cacheRead: 2, cacheWrite: 3 } },
    toolResultEntryIds: ["out"],
  });
  for (const state of [bad.snapshot, { ...s, frozen: true }]) {
    const next = step(state, event, ctx);
    assert.equal(next.snapshot.stats.input, 15);
    assert.equal(next.snapshot.stats.cached, 2);
    assert.deepEqual(next.snapshot.unread, state.frozen ? ["out"] : []);
    assert.deepEqual(effects(next, "archive_put_many"), []);
    assert.equal(next.snapshot.unsupported, state.unsupported);
  }
});

test("context_build retains the request-only guard even when stage folding is disabled", () => {
  const ctx = context({ env: { PI_LIVE_COMPACT_STAGE_FOLD: "0" } });
  const event = build(ctx, projection());
  event.messages.push({ role: "assistant", content: [{ type: "redacted_thinking" }] });
  const result = step(ready(ctx), event, ctx);
  assert.equal(result.snapshot.prepared.guard, "protected-replay");
  assert.equal(result.snapshot.appendOnly, "protected-replay");
  assert.deepEqual(effects(result, "append_message"), []);
  assert.deepEqual(effects(result, "ui_refresh"), []);
});

test("before_compact cancels a phantom length threshold only, compact resets and compact_failed logs", () => {
  const ctx = context();
  const s = ready(ctx);
  const event = {
    type: "before_compact", reason: "threshold", branchEntries: [], items: [],
    messages: [{ role: "assistant", content: [], stopReason: "length" }], ...ctx.derived,
  };
  one(step(s, event, ctx), "cancel_compaction");
  assert.deepEqual(effects(step(s, { ...event, reason: "manual" }, ctx), "cancel_compaction"), []);
  const compacted = step({ ...s, receipts: ["call"], appendOnly: "forced" },
    { type: "compact", reason: "manual", willRetry: false, entries: [], contextEntries: [], items: [], model }, ctx);
  assert.equal(compacted.snapshot.skipAfterCompact, true);
  assert.equal(compacted.snapshot.latest, 0);
  assert.equal(compacted.snapshot.stats.native, 1);
  assert.equal(compacted.snapshot.appendOnly, undefined);
  assert.deepEqual(compacted.snapshot.receipts, []);
  const failure = step(s, { type: "compact_failed", reason: "manual", aborted: false, willRetry: true, errorMessage: "x".repeat(501) }, ctx);
  assert.deepEqual(failure.snapshot, s);
  const log = one(failure, "log").payload;
  assert.equal(log.event, "compact_failed");
  assert.equal(log.error, "x".repeat(500));
});

function invite() {
  const read = file => readFileSync(new URL("./fixtures/golden/l3-invite-fold-confirm/" + file, import.meta.url), "utf8");
  const ctx = context(JSON.parse(read("host.json")));
  const { entries } = JSON.parse(read("projection.json"));
  const { returns } = JSON.parse(read("returns.json"));
  const invited = step(ready(ctx), build(ctx, entries), ctx);
  assert.equal(one(invited, "append_message").payload.content, returns[1].messages.at(-1).content);
  const call = read("events.jsonl").trim().split(/\r?\n/).map(line => JSON.parse(line))
    .find(event => event.op === "host_append_tool_call");
  const { sourceId, callId, toolName, args } = call;
  const message = {
    role: "assistant", stopReason: "toolUse",
    content: [{ type: "toolCall", id: callId, name: toolName, arguments: args }],
  };
  entries.push({ sourceId, messages: [message] });
  const event = { type: "tool_call_fold", callId, changes: args.changes, items: itemsFromProjection(entries) };
  return { ctx, entries, returns, invited, event, message, toolName };
}

test("tool_call_failed rejects only a live grant and leaves the scoped retry intact", () => {
  const { ctx, invited, event } = invite();
  const failed = { type: "tool_call_failed", callId: event.callId, reason: "Invalid fold arguments", anchor: "rtool" };
  const first = step(invited.snapshot, failed, ctx);
  assert.equal(first.snapshot.rejection.strikes, 1);
  assert.equal(first.snapshot.grant, null);
  assert.equal(first.snapshot.followUp.kind, "retry");
  const repeated = step(first.snapshot, failed, ctx);
  assert.equal(repeated.snapshot.rejection.strikes, 1);
  assert.deepEqual(repeated.snapshot.followUp, first.snapshot.followUp);
});

test("tool_call_fold rejects invalid changes before writing and preserves the model-facing message", () => {
  const { ctx, invited, event } = invite();
  const invalid = step(invited.snapshot, { ...event, changes: [{ start_id: "missing", text: "summary" }] }, ctx);
  assert.equal(invalid.decision.throw, "Unknown start_id. Copy the first ID of your range from the current notice.");
  assert.equal(invalid.snapshot.rejection.strikes, 1);
  assert.equal(invalid.snapshot.grant, null);
  assert.equal(invalid.snapshot.followUp.anchor, "rtool");
  assert.deepEqual(effects(invalid, "archive_put_many"), []);
  const paused = step({ ...invited.snapshot, frozen: true }, event, ctx);
  assert.equal(paused.decision.throw, "Live Compact is frozen");
  assert.equal(paused.snapshot.rejection.strikes, 0);
  assert.deepEqual(effects(paused, "archive_put_many"), []);
});

test("tool_call_fold requires a new archive and returns the legacy backup error on any other status", () => {
  const { ctx, invited, event } = invite();
  const writing = step(invited.snapshot, event, ctx);
  assert.equal(writing.snapshot.intent, null);
  for (const status of ["exists", "full", "unavailable", "mismatch"]) {
    const failed = putResult(writing, status, ctx);
    assert.equal(failed.decision.throw, "Shadow backup is full or unavailable");
    assert.equal(failed.snapshot.intent, null);
    assert.equal(failed.snapshot.rejection.strikes, 1);
    assert.equal(failed.snapshot.rejection.paused, true);
  }
});

test("L3 verification precedes both golden edits and savings wait for their actual projection", () => {
  const { ctx, entries, returns, invited, event, message, toolName } = invite();
  const queued = putResult(step(invited.snapshot, event, ctx), "stored", ctx);
  const { receipt } = queued.decision;
  assert.equal(JSON.stringify(receipt).replaceAll(uuid, "<uuid>"), returns[2].content[0].text);
  assert.equal(queued.snapshot.intent.exchangeBudget, Infinity);
  assert.equal(queued.snapshot.grant, null);
  const result = {
    role: "toolResult", toolCallId: event.callId, toolName, isError: false,
    content: [{ type: "text", text: JSON.stringify(receipt) }],
  };
  entries.push({ sourceId: "restool", messages: [result] });
  const turn = boundary(ctx, {
    contextEntries: entries, messageEntryId: "tool", message, toolResultEntryIds: ["restool"], toolResults: [result],
  });
  const stale = step(queued.snapshot, { ...turn, messageEntryId: "changed" }, ctx);
  assert.ok(effects(stale, "log").some(e => e.payload.event === "error"));
  assert.equal(stale.decision.errorClass, "internal");
  assert.equal(stale.decision.reasonCode, "stale_boundary");
  assert.equal(stale.snapshot.rejection.strikes, 0);
  assert.equal(stale.snapshot.intent, null);
  assert.deepEqual(effects(stale, "archive_verify"), []);
  assert.deepEqual(effects(stale, "context_edit"), []);
  assert.equal(stale.decision?.throw, undefined);
  // Isolate the post-verification guard with a pending correction whose
  // maintenance exchange is already edited by another extension.
  const correction = structuredClone(queued.snapshot);
  correction.intent.plans[0].correction = true;
  const conflict = step(correction, { ...turn, entries: [{ type: "context_edit", targetId: "tool" }] }, ctx);
  const lostAnchor = step(conflict.snapshot, {
    type: "store_verify_result", requestId: one(conflict, "archive_verify").id, ok: true,
  }, ctx);
  assert.equal(lostAnchor.decision.reasonCode, "stale_correction_anchor");
  assert.equal(lostAnchor.decision.errorClass, "internal");
  assert.equal(lostAnchor.decision.throw, undefined);
  assert.deepEqual(effects(lostAnchor, "context_edit"), []);
  assert.equal(lostAnchor.snapshot.rejection.strikes, 0);
  const verifying = step(queued.snapshot, turn, ctx);
  assert.deepEqual(effects(verifying, "context_edit"), []);
  const requestId = one(verifying, "archive_verify").id;
  assert.deepEqual(one(verifying, "archive_verify").payload.records,
    queued.snapshot.intent.plans.map(p => ({ targetId: p.target, checksum: p.checksum })));
  const verify = ok => step(verifying.snapshot, { type: "store_verify_result", requestId, ok }, ctx);
  const failed = verify(false);
  assert.deepEqual(effects(failed, "context_edit"), []);
  assert.equal(failed.snapshot.intent, null);
  assert.equal(failed.snapshot.rejection.paused, true);
  assert.equal(failed.decision.errorClass, "storage");
  assert.equal(failed.snapshot.rejection.strikes, 1);
  assert.deepEqual(failed.snapshot.pendingStoreOps, []);
  const drafted = verify(true);
  const edits = effects(drafted, "context_edit").map(({ payload }) => ({ type: "context_edit", ...payload }));
  assert.deepEqual(JSON.parse(JSON.stringify(edits).replaceAll(uuid, "<uuid>")), returns[3].entries);
  assert.equal(drafted.snapshot.stats.folds, 0);
  assert.equal(drafted.snapshot.stats.saved, 0);
  for (const { targetId, replacement } of edits) {
    const entry = entries.find(item => item.sourceEntry?.id === targetId);
    entry.messages = replacement ? [{ ...entry.messages[0], content: replacement.content }] : [];
  }
  const confirmed = step(drafted.snapshot, { type: "agent_settled", entries }, ctx);
  assert.equal(confirmed.snapshot.stats.folds, 1);
  assert.equal(confirmed.snapshot.stats.saved, 21020 - 385);
  assert.deepEqual(confirmed.snapshot.receipts, ["tool"]);
});

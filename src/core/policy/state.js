// Adapted from the Penro Loop integration in DSH Live Compact.
// Apache-2.0 portions by Xiangjin Xie. See NOTICE and LICENSE-PENRO.
import { compactionRoom, reserveTokens } from "../planner/compact-guard.js";
import { PolicyController } from "./decide.js";
import { resolveModelConservatism, resolvePreset, resolvePriceRates, resolvePricingCliff } from "./pricing.js";

// Keep this list independent of the constructors. Adding a mutable field to
// either controller must not silently change what survives a replay.
export const LEGACY_FIELDS = Object.freeze({
  snapshot: Object.freeze([
    "sessionId", "persisted", "unsafeFork", "preset", "enabled", "frozen", "panel", "statusbar",
    "owner", "awaitLocalTurn", "unsupported", "capabilities",
    "modelId", "window", "reserve", "room", "route", "pricing", "policyCfg",
    "steps", "turnIndex", "latest", "stats", "offloadTrials", "receipts", "reviewSummary",
    "skipAfterCompact", "appendOnly", "unread", "effectLedger", "pendingStoreOps", "exclusion",
    "policy", "estimators", "grant", "intent", "prepared", "proposed", "followUp", "lastRequest",
    "noticeDelivered", "ignoreStreak", "noticeCooldown", "urgentCooldown", "postFoldUntil",
    "exchangeTokens", "rejection", "calibration",
  ]),
  route: Object.freeze(["provider", "api", "id", "window", "reserve"]),
  policy: Object.freeze([
    "rentDone", "rentActive", "rentSummary", "rentMixed", "justCompacted",
    "lastUrgentHeadroom", "lastCliffHeadroom", "activeSplitUnlocked", "foldAuthorized",
    "foldOnlyLatch", "emergencyTailCount",
  ]),
  policyCfg: Object.freeze(["cfg"]),
  pricing: Object.freeze(["rates", "tier", "cliff", "cacheWriteMultiplier"]),
  estimators: Object.freeze([
    "tau", "baseTau", "deltas", "offloadAlpha", "offloadBeta", "ewmaCompactOut", "ewmaSummaryRatio",
    "ewmaFoldRatio", "prevLatest", "stageCalls", "doneCompactions", "archiveMisses", "paper",
    "experimental", "missedThisTurn", "mixedRatio", "carrySteps", "intervalSteps", "offloadDiscounts",
  ]),
  stats: Object.freeze(["peak", "saved", "input", "cached", "cuts", "folds", "native", "offloads", "miss", "reread"]),
  offloadTrials: Object.freeze(["pending", "resolved", "lastRead", "recalledThisTurn"]),
  exclusion: Object.freeze(["excluded", "missed"]),
  rejection: Object.freeze(["strikes", "consecutive", "cooldown", "paused"]),
  calibration: Object.freeze(["ewma", "maxDev", "samples"]),
});

export function snapshotPolicy(controller) {
  const { cfg, est, settings, ...policy } = controller;
  // Callbacks are supplied afresh on each dispatch. Never retain a closure
  // over the controller, its working copy of the session or the current ctx.
  const { planUrgentWork, rentCost, ...data } = cfg;
  return { policy, estimators: structuredClone({ ...est }), policyCfg: { cfg: structuredClone(data) } };
}

export function restorePolicy(snapshot, planUrgentWork) {
  const cfg = { ...structuredClone(snapshot.policyCfg.cfg), preset: snapshot.preset, planUrgentWork };
  const controller = new PolicyController(cfg);
  if (snapshot.policy) {
    for (const name of LEGACY_FIELDS.policy) controller[name] = snapshot.policy[name];
    const estimators = structuredClone(snapshot.estimators);
    for (const name of LEGACY_FIELDS.estimators) controller.est[name] = estimators[name];
  }
  return controller;
}

// Also used for the narrower follow-up scope. Insertion order matters for
// maps in live state. Sorting is a comparison concern only.
export function encodeGrant(grant) {
  if (grant == null) return grant;
  return structuredClone({ ...grant, spans: [...grant.spans], blocks: [...grant.blocks] });
}

export function decodeGrant(grant) {
  if (grant == null) return grant;
  const result = structuredClone(grant);
  result.spans = new Map(result.spans);
  result.blocks = new Map(result.blocks);
  return result;
}

export function cloneSnapshot(snapshot) {
  return structuredClone(snapshot);
}

/** @typedef {ReturnType<typeof createSnapshot>} SessionSnapshot */
export function createSnapshot(event = {}, ctx = {}) {
  const { sessionId = "", persisted = false, unsafeFork = false, capabilities = {}, model, hostSettings, usage } = event;
  const prefs = persisted && !unsafeFork ? event.prefs ?? {} : {};
  const { foldConservatism, activeWorkHysteresis } = ctx.config ?? {};
  const preset = resolvePreset(prefs.preset ?? ctx.config?.preset);
  const { id, provider, api, cost, contextWindow } = model ?? {};
  const window = usage?.contextWindow || contextWindow || 200000;
  const room = compactionRoom(model, hostSettings, usage);
  const reserve = reserveTokens(model, hostSettings);
  const route = { provider, api, id, window, reserve };
  const latest = Number.isSafeInteger(usage?.tokens) && usage.tokens >= 0 ? usage.tokens : 0;
  const rates = resolvePriceRates(id, undefined, cost);
  const tier = { preset, ...resolveModelConservatism(id, foldConservatism, preset, activeWorkHysteresis) };
  const ratio = cost?.cacheWrite / cost?.input;
  const cacheWriteMultiplier = Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
  const cliff = resolvePricingCliff(id);
  const policy = new PolicyController({
    ...tier, usableWindow: Math.max(1, window - reserve), rates, cliff, cacheWriteMultiplier,
  });
  return assertSnapshot({
    sessionId, persisted, unsafeFork, preset, enabled: prefs.enabled, frozen: prefs.frozen ?? false,
    panel: prefs.panel, statusbar: prefs.statusbar, owner: null, awaitLocalTurn: false,
    unsupported: false, capabilities: structuredClone(capabilities),
    modelId: id ?? null, window, reserve, room, route, pricing: { rates, tier, cliff, cacheWriteMultiplier },
    steps: 0, turnIndex: null, latest,
    stats: { peak: latest, saved: 0, input: 0, cached: 0, cuts: 0, folds: 0, native: 0, offloads: 0, miss: 0, reread: 0 },
    offloadTrials: { pending: [], resolved: [], lastRead: [], recalledThisTurn: [] },
    receipts: [], reviewSummary: false, skipAfterCompact: false, appendOnly: undefined, unread: [],
    effectLedger: [], pendingStoreOps: [], exclusion: { excluded: [], missed: {} },
    ...snapshotPolicy(policy),
    grant: null, intent: null, prepared: null, proposed: null, followUp: null, lastRequest: null,
    noticeDelivered: false, ignoreStreak: 0, noticeCooldown: 0, urgentCooldown: 0, postFoldUntil: 0,
    exchangeTokens: 0, rejection: { strikes: 0, consecutive: 0, cooldown: 0, paused: false },
    calibration: { ewma: 1, maxDev: 0.2, samples: 0 },
  });
}

/** @template T
 * @param {T} snapshot
 * @returns {T}
 */
export function assertSnapshot(snapshot) {
  for (const [name, fields] of Object.entries(LEGACY_FIELDS)) {
    const data = name === "snapshot" ? snapshot : snapshot[name];
    if (!data || Object.keys(data).length !== fields.length || fields.some(k => !Object.hasOwn(data, k))) {
      throw new TypeError(`Invalid SessionSnapshot fields: ${name}`);
    }
  }
  for (const key of ["enabled", "statusbar", "panel"]) {
    if (snapshot[key] !== undefined && typeof snapshot[key] !== "boolean") {
      throw new TypeError(`Invalid SessionSnapshot preference: ${key}`);
    }
  }
  const lists = [
    snapshot.receipts, snapshot.unread, snapshot.effectLedger, snapshot.pendingStoreOps,
    snapshot.exclusion.excluded, snapshot.estimators.deltas, ...Object.values(snapshot.offloadTrials),
  ];
  if (!lists.every(Array.isArray)) throw new TypeError("Invalid SessionSnapshot collection");
  const { pending, resolved, lastRead } = snapshot.offloadTrials;
  const maps = [pending, resolved, lastRead];
  for (const scope of [snapshot.grant, snapshot.followUp?.scope]) {
    if (scope != null) maps.push(scope.spans, scope.blocks);
  }
  if (!maps.every(map => Array.isArray(map) && map.every(entry => Array.isArray(entry) && entry.length === 2))) {
    throw new TypeError("Invalid SessionSnapshot map entries");
  }
  return snapshot;
}

// JSON alone drops undefined fields and turns unbounded exchange budgets
// into null. Tag every array so an arbitrary user array cannot mimic a tag.
function encode(value) {
  if (value === undefined) return ["undefined"];
  if (typeof value === "number" && !Number.isFinite(value)) return [String(value)];
  if (Object.is(value, -0)) return ["-0"];
  if (Array.isArray(value)) return ["array", value.map(encode)];
  if (value === null || ["string", "boolean", "number"].includes(typeof value)) return value;
  if (typeof value !== "object" || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    throw new TypeError("Expected plain SessionSnapshot data");
  }
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, encode(item)]));
}

function decode(value) {
  if (Array.isArray(value)) {
    switch (value[0]) {
      case "undefined": return undefined;
      case "Infinity": return Infinity;
      case "-Infinity": return -Infinity;
      case "NaN": return NaN;
      case "-0": return -0;
      case "array": return value[1].map(decode);
      default: throw new TypeError("Unknown SessionSnapshot tag");
    }
  }
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, decode(item)]));
}

export function serializeSnapshot(snapshot) {
  return JSON.stringify(encode(assertSnapshot(snapshot)));
}

export function deserializeSnapshot(json) {
  return assertSnapshot(decode(JSON.parse(json)));
}

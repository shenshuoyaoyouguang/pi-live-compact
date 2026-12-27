import { URGENT_TOKENS } from "../core/planner/l2.js";
import { resolvePreset } from "../core/policy/pricing.js";

export const CHUNK_MIN = 1000;
export const KEEP_ROUNDS = 3;
export const PRESSURE_RATIO = 0.85;
export const PRESSURE_HEADROOM = 24576;
const FAILED_MIN = 4000;

export function resolveStartTokens(contextWindow, env = process.env) {
  const setting = env.PI_LIVE_COMPACT_START;
  const configured = Number(setting);
  if (Number.isFinite(configured) && configured >= CHUNK_MIN) return configured;
  if (Number.isFinite(contextWindow) && contextWindow > 0) {
    const percent = /^\s*(\d+(?:\.\d+)?|\.\d+)%\s*$/.exec(setting ?? "");
    const ratio = percent ? Number(percent[1]) / 100 : 0;
    if (ratio > 0 && ratio <= 1) return Math.max(CHUNK_MIN, Math.floor(contextWindow * ratio));
    return Math.min(URGENT_TOKENS, Math.max(CHUNK_MIN, Math.floor(contextWindow * 0.25)));
  }
  return URGENT_TOKENS;
}

export function resolvePressureTokens(contextWindow, startTokens = URGENT_TOKENS, env = process.env) {
  if (!Number.isFinite(contextWindow) || contextWindow <= 0) return Infinity;
  const floor = Number.isFinite(startTokens) && startTokens > 0 ? Math.floor(startTokens) : CHUNK_MIN;
  const setting = String(env.PI_LIVE_COMPACT_PRESSURE ?? "").trim();
  if (setting) {
    const configured = Number(setting);
    if (Number.isFinite(configured) && configured >= CHUNK_MIN) return Math.floor(configured);
    const percent = /^(\d+(?:\.\d+)?|\.\d+)%$/.exec(setting);
    const ratio = percent ? Number(percent[1]) / 100 : 0;
    if (ratio > 0 && ratio <= 1) return Math.max(floor, Math.floor(contextWindow * ratio));
  }
  return Math.min(Math.floor(contextWindow * PRESSURE_RATIO), Math.max(floor, contextWindow - PRESSURE_HEADROOM));
}

export function resolveMaxRewriteRatio(env = process.env) {
  const raw = String(env.PI_LIVE_COMPACT_MAX_REWRITE_RATIO ?? "").trim();
  const ratio = Number(raw);
  return raw && Number.isFinite(ratio) && ratio >= 0 ? ratio : 8;
}

export function resolveGuardUserSpans(env = process.env, { totalTokens, contextWindow, startTokens } = {}) {
  const raw = String(env.PI_LIVE_COMPACT_GUARD_USER_SPANS ?? "").trim();
  if (raw) {
    const configured = Number(raw);
    if (Number.isFinite(configured) && configured >= 0) return Math.floor(configured);
  }
  if (Number.isFinite(contextWindow) && contextWindow > 0 && Number.isFinite(totalTokens)) {
    const start = startTokens ?? resolveStartTokens(contextWindow, env);
    return totalTokens < resolvePressureTokens(contextWindow, start, env) ? 1 : 0;
  }
  return 0;
}

function integerSetting(value, minimum, fallback) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= minimum ? number : fallback;
}

export function cutSettings(env = process.env) {
  return {
    keepRounds: String(env.PI_LIVE_COMPACT_KEEP_ROUNDS ?? "").trim()
      ? integerSetting(env.PI_LIVE_COMPACT_KEEP_ROUNDS, 0, KEEP_ROUNDS)
      : KEEP_ROUNDS,
    keepTokens: integerSetting(env.PI_LIVE_COMPACT_KEEP_TOKENS, 0, 0),
    chunkMin: integerSetting(env.PI_LIVE_COMPACT_CHUNK_MIN, 1, CHUNK_MIN),
    cutFailed: env.PI_LIVE_COMPACT_CUT_FAILED === "1",
    failedMin: integerSetting(env.PI_LIVE_COMPACT_FAILED_MIN, 1, FAILED_MIN),
  };
}

export function resolveRequireBackup(persisted = true, env = process.env) {
  const setting = env.PI_LIVE_COMPACT_REQUIRE_BACKUP;
  if (setting === "1") return true;
  if (setting === "0") return false;
  return persisted !== false;
}

export function resolveL2Config(env = process.env, { totalTokens = 0, contextWindow, startTokens, persisted } = {}) {
  const start = startTokens ?? resolveStartTokens(contextWindow, env);
  return Object.freeze({
    startTokens: start,
    pressureTokens: resolvePressureTokens(contextWindow, start, env),
    guardUserSpans: resolveGuardUserSpans(env, { totalTokens, contextWindow, startTokens: start }),
    maxRewriteRatio: resolveMaxRewriteRatio(env),
    requireBackup: resolveRequireBackup(persisted, env),
    settings: Object.freeze(cutSettings(env)),
    keepRoundsConfigured: Boolean(String(env.PI_LIVE_COMPACT_KEEP_ROUNDS ?? "").trim()),
  });
}

export function resolvePresetFromEnv(env = process.env) {
  return resolvePreset(env.PI_LIVE_COMPACT_PRESET?.trim() || env.PENRO_PRESET?.trim() || "latest");
}

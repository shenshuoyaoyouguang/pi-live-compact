import { randomUUID } from "node:crypto";
import {
  closeSync, constants, fchmodSync, fstatSync, fsyncSync, linkSync, lstatSync,
  openSync, readdirSync, renameSync, rmSync, writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { homedir } from "node:os";
import { logEvent } from "../trace/jsonl.js";
import { directoryInfo, InvalidRecord, loadPreferences, makePrivateDirectory, PRIVATE_MODES,
  readRegularFile, savePreferences, sessionKey, sha256 } from "./prefs.js";
import { createSearch } from "./search.js";

export const RECALL_MAX_BYTES = 8 * 1024 * 1024;
const META_MAX_BYTES = 64 * 1024;
const VERSIONS = ["v3", "v2"];
const KEY = /^[0-9a-f]{32}$/;
const ACTIVITY_MARKER = /^([0-9a-f]{32})\.(pin|evict)\.([1-9]\d{0,9})\.[0-9a-f-]{36}$/;
const LINKLESS_ERROR_CODES = new Set(["EPERM", "ENOTSUP", "EOPNOTSUPP", "EXDEV", "ENOSYS", "EINVAL"]);
const PRUNE_CACHE_TTL_MS = 60_000;
const PRUNE_CACHE_MAX_ENTRIES = 4096;
const dirBytesCache = new Map();

export function shadowRoot(env = process.env) {
  return env.PI_LIVE_COMPACT_SHADOW || join(homedir(), ".pi", "agent", "live-compact", "shadow");
}

function targetKey(sessionId, targetId) {
  return sha256(`${sessionId}\0${targetId}`).slice(0, 32);
}

function activityMarker(dir, key, kind) {
  const marker = join(dir, `${key}.${kind}.${process.pid}.${randomUUID()}`);
  writeFileSync(marker, "", { flag: "wx", mode: 0o600 });
  return () => {
    try { rmSync(marker, { force: true }); } catch { /* An unreadable marker remains conservative. */ }
  };
}

function activeKeys(dir, kind, key) {
  const keys = new Set();
  for (const name of readdirSync(dir)) {
    const match = ACTIVITY_MARKER.exec(name);
    if (!match || match[2] !== kind || (key && match[1] !== key)) continue;
    const pid = Number(match[3]);
    if (pid > 0x7fffffff) continue;
    try {
      if (pid !== process.pid) process.kill(pid, 0);
    } catch (error) {
      if (error.code === "ESRCH") {
        rmSync(join(dir, name), { force: true });
        continue;
      }
    }
    keys.add(match[1]);
  }
  return keys;
}

export function pinShadowSession(sessionId, root = shadowRoot()) {
  if (!sessionId) return undefined;
  let release;
  try {
    const base = resolve(root);
    makePrivateDirectory(base);
    const dir = join(base, ".active");
    makePrivateDirectory(dir);
    const key = sessionKey(sessionId);
    release = activityMarker(dir, key, "pin");
    // A new session pins before it checks for eviction, so either it sees the
    // evictor or the evictor sees this live session before removing files.
    if (!activeKeys(dir, "evict", key).size) return release;
  } catch {
    // Storage may be unavailable or an eviction may be finishing.
  }
  release?.();
}

function sessionDirectory(root, version, key) {
  const versionPath = join(root, version);
  const path = join(versionPath, key);
  if (directoryInfo(root) && directoryInfo(versionPath) && directoryInfo(path)) return path;
}

export function hasShadowSession(sessionId, root) {
  if (!sessionId) return false;
  try {
    return VERSIONS.some((version) => sessionDirectory(root, version, sessionKey(sessionId)));
  } catch {
    return false;
  }
}

function parseRecord(data, sessionId, key) {
  let meta;
  try {
    meta = JSON.parse(data.toString("utf8"));
  } catch {
    throw new InvalidRecord();
  }
  if (typeof meta?.targetId !== "string" || targetKey(sessionId, meta.targetId) !== key
    || !/^[0-9a-f]{64}$/.test(meta.sha256)) throw new InvalidRecord();
  return meta;
}

export function* shadowRecords(sessionId, root = shadowRoot()) {
  if (!sessionId) return;
  const key = sessionKey(sessionId);
  for (const version of VERSIONS) {
    try {
      const dir = sessionDirectory(root, version, key);
      if (!dir) continue;
      const suffix = version === "v3" ? ".meta.json" : ".json";
      for (const name of readdirSync(dir).sort()) {
        if (!name.endsWith(suffix)) continue;
        const target = name.slice(0, -suffix.length);
        if (KEY.test(target)) yield { dir, key: target, version };
      }
    } catch {
      // An unreadable version directory does not obscure records in the other version.
    }
  }
}

export function readShadowRecord({ dir, key, version }, sessionId, { maxBytes = RECALL_MAX_BYTES, toolCallId, cutId, metadataOnly = false } = {}) {
  const legacy = version === "v2";
  const file = join(dir, `${key}${legacy ? ".json" : ".meta.json"}`);
  const data = readRegularFile(file, legacy ? maxBytes : Math.min(META_MAX_BYTES, maxBytes));
  if (!data) return undefined;
  const meta = parseRecord(data, sessionId, key);
  if (toolCallId !== undefined && meta.toolCallId !== toolCallId) return undefined;
  if (cutId !== undefined && (meta.archiveKind || (meta.targetId !== cutId && meta.toolCallId !== cutId))) return undefined;
  if (metadataOnly) return meta;
  if (legacy && typeof meta.text !== "string") throw new InvalidRecord("invalid_record", meta.toolCallId);
  const path = join(dir, `${key}.txt`);
  const body = legacy ? Buffer.from(meta.text) : readRegularFile(path, maxBytes);
  if (!body || (!legacy && meta.bytes !== body.length)) throw new InvalidRecord("bytes_mismatch", meta.toolCallId);
  if (sha256(body) !== meta.sha256) throw new InvalidRecord("sha256_mismatch", meta.toolCallId);
  const text = legacy ? meta.text : body.toString("utf8");
  const lines = text.split("\n").length;
  if (!legacy && lines !== meta.lines) throw new InvalidRecord("lines_mismatch", meta.toolCallId);
  return { ...meta, text, lines, bytes: body.length, ...(legacy ? {} : { path }) };
}

// Direct, session-scoped lookup. A queued edit must still have a readable
// original when the host is ready to commit it.
export function verifyFold(target, checksum, sessionId, root) {
  const dir = sessionDirectory(root, "v3", sessionKey(sessionId));
  if (!dir) return false;
  const ref = { dir, key: targetKey(sessionId, target), version: "v3" };
  const record = readShadowRecord(ref, sessionId, { toolCallId: target });
  return record?.archiveKind === "fold" && record.sha256 === checksum;
}

function writeExclusiveDirect(path, data) {
  const flags = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0);
  let fd;
  try {
    fd = openSync(path, flags, 0o600);
  } catch (error) {
    if (error.code === "EEXIST") return false;
    throw error;
  }
  let completed = false;
  try {
    if (PRIVATE_MODES && (fstatSync(fd).mode & 0o777) !== 0o600) fchmodSync(fd, 0o600);
    writeFileSync(fd, data);
    fsyncSync(fd);
    completed = true;
    return true;
  } finally {
    closeSync(fd);
    if (!completed) {
      try { rmSync(path, { force: true }); } catch { /* A later quota pass can reclaim this session. */ }
    }
  }
}

function writeNewFile(path, data) {
  const staging = `${path}.${randomUUID()}`;
  const temp = `${staging}.tmp`;
  try {
    const fd = openSync(temp, "wx", 0o600);
    try {
      if (PRIVATE_MODES && (fstatSync(fd).mode & 0o777) !== 0o600) fchmodSync(fd, 0o600);
      writeFileSync(fd, data);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    // Publish the fsynced file with no replacement, even if a second process targets the same ID.
    renameSync(temp, staging);
    try {
      linkSync(staging, path);
      return true;
    } catch (error) {
      if (error.code === "EEXIST") return false;
      if (!LINKLESS_ERROR_CODES.has(error.code)) throw error;
      return writeExclusiveDirect(path, data);
    }
  } finally {
    for (const candidate of [temp, staging]) {
      try { rmSync(candidate, { force: true }); } catch { /* A later quota pass can reclaim this session. */ }
    }
  }
}

function shadowMaxBytes(env = process.env) {
  const bytes = Number(env.PI_LIVE_COMPACT_SHADOW_MAX_MB) * 1024 * 1024;
  return Number.isFinite(bytes) && bytes >= 1 ? Math.floor(bytes) : 512 * 1024 * 1024;
}

function directoryBytes(path, info, forceRefresh, now) {
  if (!forceRefresh) {
    const cached = dirBytesCache.get(path);
    if (cached && cached.dev === info.dev && cached.ino === info.ino
      && cached.mtimeMs === info.mtimeMs && cached.ctimeMs === info.ctimeMs
      && now - cached.ts < PRUNE_CACHE_TTL_MS) {
      return cached.bytes;
    }
  }
  const bytes = readdirSync(path).reduce((sum, name) => {
    const file = lstatSync(join(path, name), { throwIfNoEntry: false });
    return sum + (file?.isFile() ? file.size : 0);
  }, 0);
  if (dirBytesCache.size >= PRUNE_CACHE_MAX_ENTRIES && !dirBytesCache.has(path)) {
    dirBytesCache.delete(dirBytesCache.keys().next().value);
  }
  dirBytesCache.set(path, { dev: info.dev, ino: info.ino, mtimeMs: info.mtimeMs, ctimeMs: info.ctimeMs, bytes, ts: now });
  return bytes;
}

export function pruneShadow(root, sessionId, turnIndex, collected) {
  const currentKey = sessionKey(sessionId);
  const maxBytes = shadowMaxBytes();
  const directories = [];
  const now = Date.now();
  let totalBytes = 0;
  try {
    for (const version of VERSIONS) {
      const folder = join(root, version);
      if (!directoryInfo(folder)) continue;
      for (const entry of readdirSync(folder, { withFileTypes: true })) {
        if (!entry.isDirectory() || !KEY.test(entry.name)) continue;
        const path = join(folder, entry.name);
        const info = directoryInfo(path);
        if (!info) continue;
        const bytes = directoryBytes(path, info, entry.name === currentKey, now);
        totalBytes += bytes;
        if (entry.name !== currentKey) directories.push({ path, key: entry.name, info, bytes });
      }
    }
    if (totalBytes <= maxBytes) return;
    const activityDir = join(root, ".active");
    makePrivateDirectory(activityDir);
    const pinned = activeKeys(activityDir, "pin");
    for (const { path, key, info, bytes } of directories.sort((a, b) => a.info.mtimeMs - b.info.mtimeMs)) {
      if (totalBytes <= maxBytes) break;
      if (pinned.has(key)) continue;
      let release;
      try {
        release = activityMarker(activityDir, key, "evict");
        if (activeKeys(activityDir, "pin", key).size) continue;
        const currentInfo = directoryInfo(path);
        if (!currentInfo || currentInfo.ino !== info.ino || currentInfo.mtimeMs !== info.mtimeMs) continue;
        rmSync(path, { recursive: true, force: true });
        dirBytesCache.delete(path);
        totalBytes -= bytes;
        if (collected) {
          collected.evictedV3Sessions.push(key);
          collected.freedBytes += bytes;
        }
        logEvent({ event: "shadow_eviction", result: "removed", bytes, totalBytes, turnIndex });
      } catch {
        logEvent({ event: "shadow_eviction", result: "failed", turnIndex });
      } finally {
        release?.();
      }
    }
    if (collected) collected.overLimit = totalBytes > maxBytes;
    if (totalBytes > maxBytes) logEvent({ event: "shadow_eviction", result: "over_limit", totalBytes, maxBytes, turnIndex });
  } catch {
    logEvent({ event: "shadow_eviction", result: "failed", turnIndex });
  }
}

// A card can be priced before creating the backup. Only rememberOriginal
// verifies that a readable copy actually exists at this destination.
export function shadowTarget(sessionId, targetId, root) {
  const dir = vaultDirectory(sessionId, root);
  const key = targetKey(sessionId, targetId);
  return { dir, key, path: join(dir, `${key}.txt`) };
}

export function rememberOriginal(cut, sessionId, root = shadowRoot(), { turnIndex, deferPrune = false } = {}) {
  const targetId = String(cut.targetId || cut.toolCallId || "");
  function unavailable(status, reason) {
    logEvent({ event: "shadow", result: status, targetId, reason, turnIndex });
    return { status };
  }
  if (!targetId || !sessionId) return unavailable("unavailable", !targetId ? "missing_target" : "missing_session");

  const base = resolve(root);
  const { dir, key, path } = shadowTarget(sessionId, targetId, base);
  const body = Buffer.from(cut.text);
  const checksum = sha256(body);
  try {
    makePrivateDirectory(base);
    const folder = join(base, "v3");
    makePrivateDirectory(folder);
    makePrivateDirectory(dir);
    const ref = { dir, key, version: "v3" };
    const maxBytes = Math.max(META_MAX_BYTES, body.length);
    const prior = readShadowRecord(ref, sessionId, { maxBytes });
    if (prior) {
      if (prior.sha256 !== checksum) throw new InvalidRecord("changed_body");
      return { status: "exists", path: prior.path };
    }

    const oldDir = sessionDirectory(base, "v2", sessionKey(sessionId));
    if (oldDir) {
      const old = readShadowRecord({ dir: oldDir, key, version: "v2" }, sessionId, {
        maxBytes: Math.max(RECALL_MAX_BYTES, body.length * 6 + META_MAX_BYTES),
      });
      if (old && old.sha256 !== checksum) throw new InvalidRecord("changed_body");
    }

    if (cut.archiveKind && (body.length > RECALL_MAX_BYTES ||
        directoryBytes(dir, directoryInfo(dir), true, Date.now()) + body.length + 2048 > shadowMaxBytes())) {
      return unavailable("full", "archive_limit");
    }
    const metaPath = join(dir, `${key}.meta.json`);
    if (!writeNewFile(path, body)) {
      const existing = readRegularFile(path, body.length);
      if (!existing || sha256(existing) !== checksum) throw new InvalidRecord("changed_body");
    }
    const meta = {
      targetId,
      ...(cut.archiveKind ? { archiveKind: cut.archiveKind } : {}),
      ...(cut.archiveKind === "fold" ? { transcriptVersion: 2 } : {}),
      toolCallId: cut.toolCallId || "",
      toolName: cut.toolName || "",
      sha256: checksum,
      bytes: body.length,
      lines: cut.text.split("\n").length,
      ts: new Date().toISOString(),
      ...(typeof cut.fullOutputPath === "string" && cut.fullOutputPath.length <= 4096 ? { fullOutputPath: cut.fullOutputPath } : {}),
    };
    const stored = writeNewFile(metaPath, JSON.stringify(meta));
    if (!stored && readShadowRecord(ref, sessionId, { maxBytes })?.sha256 !== checksum) throw new InvalidRecord("changed_body");
    if (!deferPrune) pruneShadow(base, sessionId, turnIndex);
    return { status: stored ? "stored" : "exists", path };
  } catch (error) {
    if (error instanceof InvalidRecord) return unavailable("mismatch", error.message);
    return unavailable("unavailable", error.code || "storage_error");
  }
}

export function vaultDirectory(id, root = shadowRoot()) {
  return join(resolve(root), "v3", sessionKey(id));
}

/** @returns {import("../../core/ports/store.js").StorePort} */
export function createV3Store({ root = shadowRoot(), renderers } = {}) {
  const records = sessionId => shadowRecords(sessionId, root);
  const readRecord = (sessionId, ref, options) => readShadowRecord(ref, sessionId, options);
  const search = createSearch({ records, readRecord }, renderers);
  return {
    pin: sessionId => pinShadowSession(sessionId, root),
    hasSession: sessionId => hasShadowSession(sessionId, root),
    readPrefs: sessionId => loadPreferences(sessionId, root),
    writePrefs: (sessionId, prefs) => savePreferences(sessionId, root, prefs),
    putMany(sessionId, inputs, { turnIndex, deferPrune, stopOnFailure } = {}) {
      const results = [];
      for (const input of inputs) {
        const result = rememberOriginal(input, sessionId, root, { turnIndex, deferPrune });
        results.push({ targetId: String(input.targetId || input.toolCallId || ""), ...result });
        // L3 queue aborts on the first non-stored result. L2 visits all records.
        if (stopOnFailure && result.status !== "stored") break;
      }
      return results;
    },
    read(sessionId, targetId, options) {
      if (!sessionId || !targetId) return null;
      const key = targetKey(sessionId, targetId);
      for (const version of VERSIONS) {
        const dir = sessionDirectory(root, version, sessionKey(sessionId));
        if (!dir) continue;
        const record = readShadowRecord({ dir, key, version }, sessionId, options);
        if (record) return record;
      }
      return null;
    },
    verifyFold: (sessionId, targetId, checksum) => verifyFold(targetId, checksum, sessionId, root),
    records, readRecord, ...search,
    // v3 pins entire sessions. It has no reference table or separate blob index.
    syncRefs() {},
    selfCheck: () => ({ invalid: 0, orphanBlobs: 0, orphanRecords: 0 }),
    collect({ currentSessionId, turnIndex }) {
      const result = { evictedRecords: 0, evictedBlobs: 0, evictedV3Sessions: [], freedBytes: 0, overLimit: false };
      pruneShadow(root, currentSessionId, turnIndex, result);
      return result;
    },
    prune(sessionId, { turnIndex, deferPrune } = {}) {
      if (!deferPrune) pruneShadow(root, sessionId, turnIndex);
    },
  };
}

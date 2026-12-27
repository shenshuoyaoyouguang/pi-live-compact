import { createHash, randomUUID } from "node:crypto";
import { chmodSync, closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync,
  renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// The preferences file and shadow bodies share directory, file and key checks.
export const PRIVATE_MODES = process.platform !== "win32";

export class InvalidRecord extends Error {
  constructor(reason = "invalid_record", toolCallId) {
    super(reason);
    this.toolCallId = toolCallId;
  }
}

export function sha256(value) {
  return createHash("sha256").update(Buffer.isBuffer(value) ? value : String(value)).digest("hex");
}

export function sessionKey(sessionId) {
  return sha256(sessionId).slice(0, 32);
}

export function directoryInfo(path) {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (info && !info.isDirectory()) throw new Error("unsafe_shadow_directory");
  return info;
}

export function makePrivateDirectory(path) {
  if (!directoryInfo(path)) {
    const created = mkdirSync(path, { recursive: true, mode: 0o700 });
    if (created && PRIVATE_MODES) chmodSync(path, 0o700);
  }
  const info = directoryInfo(path);
  if (!info || (PRIVATE_MODES && (info.mode & 0o777) !== 0o700)) throw new Error("unprotected_shadow_directory");
}

export function readRegularFile(path, limit) {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info) return undefined;
  if (!info.isFile() || info.size > limit) throw new InvalidRecord();
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.size > limit) throw new InvalidRecord();
    const bytes = readFileSync(fd);
    if (bytes.length > limit) throw new InvalidRecord();
    return bytes;
  } finally {
    closeSync(fd);
  }
}

// Preferences are private per-session metadata. Keep them out of the projection,
// archive index and eviction pool. Reading defaults never creates storage.
export function loadPreferences(id, root) {
  if (!id) return;
  try {
    const dir = join(root, ".settings");
    if (!directoryInfo(root) || !directoryInfo(dir)) return;
    makePrivateDirectory(root);
    makePrivateDirectory(dir);
    const bytes = readRegularFile(join(dir, sessionKey(id) + ".json"), 1024);
    if (!bytes) return;
    const { preset, frozen, enabled, panel, statusbar } = JSON.parse(bytes.toString("utf8"));
    if (!["latest", "experimental", "paper-v1"].includes(preset) || typeof frozen !== "boolean") return;
    const preferences = { preset, frozen };
    if (typeof enabled === "boolean") preferences.enabled = enabled;
    if (typeof panel === "boolean") preferences.panel = panel;
    if (typeof statusbar === "boolean") preferences.statusbar = statusbar;
    return preferences;
  } catch { /* Untrusted or incomplete metadata cannot set options. */ }
}

export function savePreferences(id, root, { preset, frozen, enabled, panel, statusbar }) {
  if (!id) return false;
  const dir = join(root, ".settings");
  const target = join(dir, sessionKey(id) + ".json");
  const staging = target + "." + randomUUID();
  try {
    makePrivateDirectory(root);
    makePrivateDirectory(dir);
    writeFileSync(staging, JSON.stringify({ preset, frozen, enabled, panel, statusbar }), { mode: 0o600, flag: "wx" });
    try { renameSync(staging, target); }
    finally { rmSync(staging, { force: true }); }
    return true;
  } catch { return false; }
}

import { createHash } from "node:crypto";
import { createSearch } from "../../src/adapters/store/search.js";
import { LIMITS } from "../../src/core/protocol.js";

const hash = text => createHash("sha256").update(text).digest("hex");
const keyOf = (id, target) => hash(`${id}\0${target}`).slice(0, 32);
const dirOf = id => "/memory/v3/" + hash(id).slice(0, 32);

// Deterministic v3 substitute for replay. It has no disk quota or eviction.
/** @returns {import("../../src/core/ports/store.js").StorePort} */
export function createMemoryStore({ renderers } = {}) {
  const sessions = new Map();
  const preferences = new Map();

  function* records(id) {
    const session = sessions.get(id);
    if (!session) return;
    for (const key of [...session.keys()].sort()) yield { dir: dirOf(id), key, version: "v3" };
  }

  function readRecord(id, { key }, { maxBytes = LIMITS.RECALL_MAX_BYTES, toolCallId, cutId, metadataOnly } = {}) {
    const record = sessions.get(id)?.get(key);
    if (!record) return;
    const { text, path, ...meta } = record;
    if (Buffer.byteLength(JSON.stringify(meta)) > Math.min(65536, maxBytes)) throw Error("invalid_record");
    if (toolCallId !== undefined && meta.toolCallId !== toolCallId) return;
    if (cutId !== undefined && (meta.archiveKind || (meta.targetId !== cutId && meta.toolCallId !== cutId))) return;
    if (metadataOnly) return meta;
    if (meta.bytes > maxBytes) throw Error("invalid_record");
    return { ...meta, text, path };
  }

  function put(id, input) {
    const targetId = String(input.targetId || input.toolCallId || "");
    if (!targetId || !id) return { targetId, status: "unavailable" };
    if (!sessions.has(id)) sessions.set(id, new Map());
    const session = sessions.get(id);
    const key = keyOf(id, targetId);
    const path = dirOf(id) + "/" + key + ".txt";
    const { text, archiveKind, fullOutputPath } = input;
    const bytes = Buffer.byteLength(text);
    const sha256 = hash(text);
    const prior = session.get(key);
    if (prior) return prior.sha256 === sha256 ? { targetId, status: "exists", path } : { targetId, status: "mismatch" };
    if (archiveKind && bytes > LIMITS.RECALL_MAX_BYTES) return { targetId, status: "full" };
    session.set(key, {
      targetId, ...(archiveKind ? { archiveKind } : {}),
      ...(archiveKind === "fold" ? { transcriptVersion: 2 } : {}),
      toolCallId: input.toolCallId || "", toolName: input.toolName || "",
      sha256, bytes, lines: text.split("\n").length, ts: "1970-01-01T00:00:00.000Z",
      ...(typeof fullOutputPath === "string" && fullOutputPath.length <= 4096 ? { fullOutputPath } : {}),
      text, path,
    });
    return { targetId, status: "stored", path };
  }

  return {
    pin: id => id ? () => {} : undefined,
    hasSession: id => sessions.has(id),
    records, readRecord,
    read(id, target, options) {
      if (!id || !target) return null;
      return readRecord(id, { key: keyOf(id, target) }, options) ?? null;
    },
    verifyFold(id, target, checksum) {
      const record = readRecord(id, { key: keyOf(id, target) }, { toolCallId: target });
      return record?.archiveKind === "fold" && record.sha256 === checksum;
    },
    putMany(id, inputs, { stopOnFailure = false } = {}) {
      const results = [];
      for (const input of inputs) {
        const result = put(id, input);
        results.push(result);
        if (stopOnFailure && result.status !== "stored") break;
      }
      return results;
    },
    ...createSearch({ records, readRecord }, renderers),
    readPrefs: id => structuredClone(preferences.get(id)),
    writePrefs(id, { preset, frozen, enabled, panel, statusbar }) {
      if (!id) return false;
      const prefs = { preset, frozen };
      for (const [key, value] of Object.entries({ enabled, panel, statusbar })) {
        if (typeof value === "boolean") prefs[key] = value;
      }
      if (["latest", "experimental", "paper-v1"].includes(preset) && typeof frozen === "boolean") preferences.set(id, prefs);
      else preferences.delete(id);
      return true;
    },
    syncRefs() {},
    prune() {},
    collect: () => ({ evictedRecords: 0, evictedBlobs: 0, evictedV3Sessions: [], freedBytes: 0, overLimit: false }),
    selfCheck: () => ({ invalid: 0, orphanBlobs: 0, orphanRecords: 0 }),
  };
}

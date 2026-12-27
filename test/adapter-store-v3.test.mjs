import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path, { join } from "node:path";
import test from "node:test";
import { createV3Store } from "../src/adapters/store/v3.js";
import { logEvent } from "../src/adapters/trace/jsonl.js";
import { directory } from "../src/core/archive/directory.js";
import { excerpt, foldIndex, recordInfo, renderArchive } from "../src/core/archive/readable.js";
import { archiveTarget } from "../src/core/archive/targets.js";
import { safeSliceStart } from "../src/core/model/tokens.js";
import { recallShadow } from "../src/recall.mjs";
import * as legacy from "../src/shadow.mjs";
import { logEvent as legacyLog } from "../src/telemetry.mjs";
import { createMemoryStore } from "./support/memory-store.js";

const ctx = { paths: { ...path, tmpDir: tmpdir() }, byteLength: Buffer.byteLength };
const renderers = {
  archiveTarget, safeSliceStart,
  recordInfo: record => recordInfo(record, ctx),
  excerpt: (record, offset, limit, at) => excerpt(record, offset, limit, at, ctx),
  foldIndex: metadata => foldIndex(metadata, ctx),
  renderArchive: (record, catalog) => renderArchive(record, catalog, directory, ctx),
};

function fixture(t) {
  const base = mkdtempSync(join(tmpdir(), "pi-lc-port-"));
  const root = join(base, "shadow");
  const env = {
    PI_LIVE_COMPACT_LOG: join(base, "events.jsonl"),
    PI_LIVE_COMPACT_SHADOW_MAX_MB: "10",
  };
  for (const [key, value] of Object.entries(env)) {
    const before = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (before === undefined) delete process.env[key];
      else process.env[key] = before;
    });
  }
  t.after(() => rmSync(base, { recursive: true, force: true }));
  return { base, root, store: createV3Store({ root, renderers }) };
}

const cut = { targetId: "entry", toolCallId: "call", toolName: "bash", text: "abc\n原文\n" };
const fold = {
  targetId: "fold:abc", toolCallId: "fold:abc", toolName: "live_compact_context", archiveKind: "fold",
  text: JSON.stringify([{ role: "assistant", content: [{ type: "text", text: "abc" }] }]),
};

test("putMany matches each rememberOriginal result, including paths and non-stored statuses", t => {
  const { base, root, store } = fixture(t);
  const old = join(base, "old");
  process.env.PI_LIVE_COMPACT_SHADOW_MAX_MB = "0.001";
  const inputs = [cut, cut, { ...cut, text: "changed" }, { targetId: "", text: "" }, fold];
  const expected = inputs.map(input => {
    const result = legacy.rememberOriginal(input, "s", old);
    if (result.path) result.path = join(root, path.relative(old, result.path));
    return { targetId: input.targetId, ...result };
  });
  assert.deepEqual(expected.map(r => r.status), ["stored", "exists", "mismatch", "unavailable", "full"]);
  assert.deepEqual(store.putMany("s", inputs), expected);
  assert.deepEqual(store.read("s", "entry"), legacy.readShadowRecord([...legacy.shadowRecords("s", root)][0], "s"));
  assert.equal(store.read("other", "entry"), null);
  assert.equal(store.read("s", "entry", { toolCallId: "other" }), null);
});

test("fold writes stop on the first conflict and verification checks the original body", t => {
  const { root, store } = fixture(t);
  const results = store.putMany("s", [fold, fold, cut], { stopOnFailure: true });
  assert.deepEqual(results.map(r => r.status), ["stored", "exists"]);
  assert.equal(store.read("s", cut.targetId), null);
  const checksum = legacy.sha256(fold.text);
  assert.equal(legacy.verifyFold(fold.targetId, checksum, "s", root), true);
  assert.equal(store.verifyFold("s", fold.targetId, checksum), true);
  assert.equal(store.verifyFold("s", fold.targetId, "wrong"), false);
  writeFileSync(results[0].path, fold.text.replace("abc", "bad"));
  const error = { message: "sha256_mismatch", toolCallId: fold.toolCallId };
  assert.throws(() => legacy.verifyFold(fold.targetId, checksum, "s", root), error);
  assert.throws(() => store.verifyFold("s", fold.targetId, checksum), error);
  assert.throws(() => store.read("s", fold.targetId), error);
  assert.equal(store.read("s", fold.targetId, { metadataOnly: true }).sha256, checksum);
  assert.deepEqual(store.find("s", { pattern: "abc" }), { hits: [], skipped: 1 });
  assert.deepEqual(store.recall("s", { toolCallId: fold.targetId }), recallShadow({ toolCallId: fold.targetId }, "s", root));
});

test("v2 and v3 reads, search order, scan limits and recall sources match legacy", t => {
  const { root, store } = fixture(t);
  const dir = join(root, "v2", legacy.sha256("s").slice(0, 32));
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const key = legacy.sha256("s\0entry").slice(0, 32);
  writeFileSync(join(dir, key + ".json"), JSON.stringify({ ...cut, sha256: legacy.sha256(cut.text) }), { mode: 0o600 });
  assert.deepEqual(store.read("s", "entry"), legacy.readShadowRecord([...legacy.shadowRecords("s", root)][0], "s"));
  assert.equal(store.putMany("s", [{ ...cut, text: "changed" }])[0].status, "mismatch");
  assert.equal(legacy.rememberOriginal(cut, "s", root).status, "stored");
  const ingress = { ...cut, targetId: "ingress:abc", toolCallId: "ingress:abc", archiveKind: "ingress" };
  assert.deepEqual(store.putMany("s", [fold, ingress]).map(r => r.status), ["stored", "stored"]);
  assert.deepEqual([...store.records("s")], [...legacy.shadowRecords("s", root)]);
  for (const pattern of ["abc", "原", "/ABC/i", "/[/", ""]) {
    for (const options of [{}, { maxScanBytes: 1 }]) {
      assert.deepEqual(store.find("s", { pattern }, options), recallShadow({ pattern }, "s", root, options));
    }
  }
  for (const toolCallId of ["call", "cut:entry#L2", "abc", "fold:index", "fold:abc:catalog", "fold:abc", "unknown"]) {
    const actual = [], expected = [];
    assert.deepEqual(store.recall("s", { toolCallId }, { onRead: (...a) => actual.push(a) }),
      recallShadow({ toolCallId }, "s", root, { onRead: (...a) => expected.push(a) }));
    assert.deepEqual(actual, expected);
  }
});

test("session preferences interoperate in both directions without creating archives", t => {
  const { root, store } = fixture(t);
  assert.equal(store.readPrefs("s"), undefined);
  store.syncRefs("s", ["entry"]);
  assert.deepEqual(store.selfCheck(1024), { invalid: 0, orphanBlobs: 0, orphanRecords: 0 });
  assert.equal(existsSync(root), false);
  const prefs = { preset: "paper-v1", frozen: true, enabled: false, panel: true, statusbar: false };
  assert.equal(store.writePrefs("s", prefs), true);
  assert.deepEqual(legacy.loadPreferences("s", root), prefs);
  assert.equal(legacy.savePreferences("s", root, { ...prefs, frozen: false }), true);
  assert.deepEqual(store.readPrefs("s"), { ...prefs, frozen: false });
  assert.equal(store.readPrefs("other"), undefined);
  assert.equal(store.hasSession("s"), false);
});

test("deferred prune respects legacy pins and reports reclaimed session bytes", t => {
  const { root, store } = fixture(t);
  process.env.PI_LIVE_COMPACT_SHADOW_MAX_MB = "0.001";
  const release = legacy.pinShadowSession("old", root);
  const body = { ...cut, text: "x".repeat(2048) };
  store.putMany("old", [body]);
  store.putMany("current", [body], { deferPrune: true });
  assert.equal(store.collect({ currentSessionId: "current" }).overLimit, true);
  assert.equal(store.hasSession("old"), true);
  release();
  store.prune("current", { deferPrune: true });
  assert.equal(store.hasSession("old"), true);
  const result = store.collect({ currentSessionId: "current" });
  assert.deepEqual(result.evictedV3Sessions, [legacy.sha256("old").slice(0, 32)]);
  assert.ok(result.freedBytes >= 2048);
  assert.equal(legacy.hasShadowSession("old", root), false);
  assert.equal(store.hasSession("current"), true);
});

test("JSONL rotation preserves legacy event fields and defaults", t => {
  const { base } = fixture(t);
  function lines(write, file) {
    const env = { PI_LIVE_COMPACT_LOG: file, PI_LIVE_COMPACT_LOG_MAX_KB: "0.01" };
    write({ event: "turn", turnIndex: 2 }, env);
    write({ event: "cut", tailTokens: 19 }, env);
    return [file + ".1", file].map(name => {
      const { timestamp, ...entry } = JSON.parse(readFileSync(name, "utf8"));
      assert.equal(new Date(timestamp).toISOString(), timestamp);
      return entry;
    });
  }
  assert.deepEqual(lines(logEvent, join(base, "new.jsonl")), lines(legacyLog, join(base, "old.jsonl")));
});

test("the in-memory store supports synchronous replay and isolates session data", t => {
  const { store } = fixture(t);
  const memory = createMemoryStore({ renderers });
  const inputs = [cut, fold, cut, { ...cut, text: "changed" }];
  const statuses = results => results.map(({ targetId, status }) => ({ targetId, status }));
  assert.deepEqual(statuses(memory.putMany("s", inputs)), statuses(store.putMany("s", inputs)));
  assert.equal(memory.verifyFold("s", fold.targetId, legacy.sha256(fold.text)), true);
  assert.equal(memory.read("other", cut.targetId), null);
  assert.deepEqual(memory.find("s", { pattern: "abc" }), store.find("s", { pattern: "abc" }));
  assert.deepEqual(memory.recall("s", { toolCallId: "call" }), store.recall("s", { toolCallId: "call" }));
});

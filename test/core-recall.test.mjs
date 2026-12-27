import assert from "node:assert/strict";
import { posix } from "node:path";
import test from "node:test";
import { directory } from "../src/core/archive/directory.js";
import { excerpt, foldIndex, renderArchive } from "../src/core/archive/readable.js";
import { directory as legacyDirectory } from "../src/penro-directory.js";

const ctx = { byteLength: Buffer.byteLength, paths: { ...posix, tmpDir: "/tmp" } };

test("recall paging preserves surrogate pairs and only reports validated temporary paths", () => {
  const text = "skip\n" + "a".repeat(19999) + "😀tail\nskip";
  const record = { toolCallId: "a", toolName: "read", lines: 3, bytes: Buffer.byteLength(text), text, fullOutputPath: "/tmp/a" };
  const first = excerpt(record, 2, 1, undefined, ctx);
  assert.equal(first.text, "a".repeat(19999));
  assert.equal(first.fullOutputPath, "/tmp/a");
  assert.equal(first.nextCharOffset, 20000);
  assert.equal(first.truncated, true);
  const next = excerpt({ ...record, fullOutputPath: "/tmp/../a" }, 2, 1, first.nextCharOffset, ctx);
  assert.equal(next.text, "😀tail");
  assert.equal(next.linesReturned, 1);
  assert.ok(!("fullOutputPath" in next));
  assert.ok(!("nextCharOffset" in next));
  for (const bad of [0, 20001, Infinity]) {
    assert.deepEqual(excerpt(record, 2, 1, bad, ctx), { error: "字符位置无效，请使用上次返回的 nextCharOffset。" });
  }
  assert.equal(excerpt(record, 4, 1, 1, ctx).linesReturned, 0);
});

test("fold index filters readable metadata and preserves reverse lexical order and byte count", () => {
  const metadata = [
    { archiveKind: "fold", ts: "2026-01", targetId: "fold:a", bytes: 123 },
    { archiveKind: "fold", ts: "2026-02", targetId: "fold:b", bytes: 2 },
    { archiveKind: "fold", ts: "2026-03", targetId: "fold:index", bytes: 9 },
    { archiveKind: "cut", ts: "2026-03", targetId: "fold:c", bytes: 8 },
    undefined,
  ];
  const before = structuredClone(metadata);
  const text = "2026-02 fold:b:catalog (2 bytes)\n2026-01 fold:a:catalog (123 bytes)";
  assert.deepEqual(foldIndex(metadata, ctx), { toolCallId: "fold:index", text, lines: 2, bytes: Buffer.byteLength(text) });
  assert.deepEqual(metadata, before);
  assert.deepEqual(foldIndex([], ctx), { toolCallId: "fold:index", text: "", lines: 0, bytes: 0 });
});

test("archive transcripts and catalogs use the original transcript version and retain the record metadata", () => {
  const messages = [{ role: "assistant", content: [{ type: "text", text: '{"a":[1,2]}' }] }];
  for (const transcriptVersion of [undefined, 1, 2]) {
    const record = { archiveKind: "fold", transcriptVersion, targetId: "fold:123", text: JSON.stringify(messages), bytes: 90 };
    const expected = legacyDirectory(messages, record.targetId, transcriptVersion === 2);
    for (const catalog of [true, false]) {
      const text = catalog ? expected.catalog : expected.transcript;
      assert.deepEqual(renderArchive(record, catalog, directory, ctx), { ...record, text, lines: text.split("\n").length });
    }
  }
  const plain = { archiveKind: "ingress", text: "text" };
  assert.equal(renderArchive(plain, false, assert.fail, ctx), plain);
});

import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import * as legacyDirectory from "../src/penro-directory.js";
import * as legacyIds from "../src/penro-ids.js";
import * as legacyReads from "../src/penro-read-targets.js";
import * as legacyRoute from "../src/penro-route.js";
import * as legacyView from "../src/penro-structure-view.js";
import { checkpoint, checkpointId, checkpointMinima, directory, directoryText } from "../src/core/archive/directory.js";
import { appendOnlyReason, protectedReason, sessionPaused } from "../src/core/archive/guards.js";
import { readable, recoverBody } from "../src/core/archive/readable.js";
import { archiveTarget, failedCalls, readTargets, validArchiveId, validId } from "../src/core/archive/targets.js";

const ctx = { paths: path, byteLength: Buffer.byteLength };

test("archive selectors keep the result and line bounds separate from ID validation", () => {
  for (const id of ["call-1", "call|item", "call||item", "..", "a/b", "a".repeat(240), "a".repeat(241), null]) {
    assert.equal(validId(id), legacyIds.validId(id));
    for (const kind of ["ingress", "cut", "fold"]) {
      assert.equal(validArchiveId(kind, id), legacyIds.validArchiveId(kind, id));
    }
  }
  assert.equal(validArchiveId("ingress", "call|item"), true);
  assert.equal(validArchiveId("cut", "call|item"), false);
  assert.deepEqual(archiveTarget("call#S0#L02-L5"), { key: "call", resultSeq: 0, first: "02", last: "5" });
  for (const key of ["fold:abc#S1", "call#S9007199254740992", "cut:id#L1", "call#L1#S2", "x".repeat(301)]) {
    assert.deepEqual(archiveTarget(key), legacyIds.archiveTarget(key));
  }
});

test("archive parsing preserves tool filters, path normalization and optional file collection", () => {
  const root = "C:/vault/session";
  const file = "a".repeat(32) + ".txt";
  const cases = [
    ["read", { paths: ["C:\\vault\\session\\" + file, "src/../a.js", "./a.js"], note: ".penro/history.txt" }],
    ["rg", { query: ".penro/history.txt", path: ".penro/session/tool-out/1" }],
    ["custom", { nested: [{ path: ".penro/session/catalog/1" }, "tool-out/2"] }],
    ["bash", { command: "env X=1 command grep -A 2 needle 'src/a b.js' > out.txt && cat tool-out/3" }],
    ["bash", { command: "false && cat tool-out/4; cat < .penro/history.txt" }],
    ["write", { path: "tool-out/5" }],
    ["penro_context", { action: "read" }],
    ["live_compact_recall", { path: "tool-out/6" }],
    ["read", null],
  ];
  for (const [tool, args] of cases) {
    const raw = args ? JSON.stringify(args) : "{";
    for (const collect of [false, true]) {
      const files = collect ? new Set() : undefined;
      const expected = legacyReads.readTargets(tool, raw, root, files);
      const actual = readTargets(tool, raw, root, collect, ctx);
      assert.deepEqual(actual.targets, expected, tool);
      assert.deepEqual(actual.files, files, tool);
      if (collect) assert.deepEqual([...actual.files], [...files], tool);
    }
  }
  const errors = [{ isError: true, toolCallId: "a", resultFor: "b", resultContents: { c: "" } },
    { resultErrors: { d: true, e: false } }];
  assert.deepEqual([...failedCalls(errors)], ["a", "b", "c", "d"]);
});

test("structured views round-trip JSON spacing, reserved markers and multibyte boundary lines", () => {
  for (const text of [' { "k" : [0, "x"] }\n', "{bad", "@@continued 1\n@@ r1 revision=3",
    "🙂".repeat(749) + "xxx", "🙂".repeat(750)]) {
    const view = readable(text, ctx);
    assert.equal(view, legacyView.readable(text));
    assert.equal(recoverBody(view), text);
  }
  assert.match(readable("🙂".repeat(750), ctx), /^@@continued 3\n/);
});

test("checkpoint directories preserve links, transcript lines and minimum costs for overlapping ranges", () => {
  const target = "fold:1234-abcd";
  const messages = [
    { role: "assistant", content: [{ type: "text", text: "stage\n[shadow:fold:abc]\n<penro_directory>\n..." }] },
    { role: "toolResult", toolCallId: "a|b", content: [{ type: "text", text: "[shadow:ingress:a|b]" }] },
    { role: "assistant", content: [{ type: "toolCall", name: "read", arguments: { path: "a" } }] },
    { role: "assistant", content: [{ type: "text", text: "文".repeat(3200) }] },
  ];
  const before = structuredClone(messages);
  const expected = legacyDirectory.directory(messages, target);
  assert.deepEqual(directory(messages, target, true, ctx), expected);
  assert.equal(directoryText(messages, target, undefined, ctx), expected.text);
  assert.equal(checkpointId(messages[0]), "abc");
  assert.equal(checkpoint("done", target, expected.text), legacyDirectory.checkpoint("done", target, expected.text));
  const offsets = [0, 1, 3, 4];
  const rows = checkpointMinima(messages, offsets, undefined, undefined, ctx);
  assert.equal(rows.length, offsets.length - 1);
  for (let i = 0; i < rows.length; i++) {
    for (let j = i + 1; j < offsets.length; j++) {
      const slice = messages.slice(offsets[i], offsets[j]);
      assert.equal(rows[i].minima[j], legacyDirectory.checkpointMinimum(slice));
    }
  }
  assert.deepEqual(messages, before);
});

test("append-only protection distinguishes plain reasoning and reuses only the matching prepared route", () => {
  const model = { id: "vendor/gpt-6.2", api: "openai-responses" };
  const plain = { role: "assistant", api: "openai-completions",
    content: [{ type: "thinking", thinkingSignature: "reasoning_content" }] };
  const signed = { role: "assistant", content: [{ type: "redacted_thinking" }] };
  for (const mode of ["on", "off", "auto"]) {
    for (const messages of [[], [plain], [signed]]) {
      assert.equal(appendOnlyReason(mode, model, messages), legacyRoute.appendOnlyReason(mode, model, messages));
    }
  }
  for (const state of [{ enabled: false }, { frozen: true }, { enabled: true, frozen: false }]) {
    assert.equal(sessionPaused(state), legacyRoute.sessionPaused(state));
  }
  const prepared = { route: "a", guard: "forced" };
  const config = { appendOnlyGuard: "auto" };
  assert.equal(protectedReason({ route: "a", prepared }, config, model, [signed]), "forced");
  assert.equal(protectedReason({ route: "b", prepared }, config, model, [signed]), "protected-replay");
});

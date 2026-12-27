import assert from "node:assert/strict";
import test from "node:test";
import { SessionEstimators as LegacyEstimators } from "../src/penro-estimators.js";
import * as legacyFold from "../src/penro-fold.js";
import * as legacyPolicy from "../src/penro-policy.js";
import { sha256 } from "../src/shadow.mjs";
import { inventoryContext, safeFoldGroups } from "../src/core/inventory/context.js";
import { activeUser, groupsOf, prefixKey, soloCall } from "../src/core/inventory/groups.js";
import { itemsFromProjection, projectionHasCompaction } from "../src/core/model/messages.js";
import { SessionEstimators } from "../src/core/policy/estimators.js";
import { resolvePreset } from "../src/core/policy/pricing.js";
import { LIMITS } from "../src/core/protocol.js";

const ctx = { byteLength: Buffer.byteLength, hash: sha256 };
const assistant = text => ({ role: "assistant", content: [{ type: "text", text }] });
const call = name => ({ role: "assistant", content: [{ type: "toolCall", name, id: "call" }] });
const result = toolName => ({ role: "toolResult", toolCallId: "call", toolName, content: [] });

test("projection keeps source precedence and dense indices and recognizes both compaction signals", () => {
  const first = assistant("one"), second = assistant("two");
  const entries = [
    { sourceEntry: { id: "a" }, sourceId: "other", messages: [null, first] },
    { sourceId: "b", message: second },
    { messages: [], message: first },
  ];
  const before = structuredClone(entries);
  const items = itemsFromProjection(entries);
  assert.deepEqual(items, [{ index: 0, sourceId: "a", message: first }, { index: 1, sourceId: "b", message: second }]);
  assert.equal(projectionHasCompaction(entries, items), false);
  for (const type of ["compaction", "branch_summary"]) {
    assert.equal(projectionHasCompaction([{ sourceEntry: { type } }], items), true);
  }
  for (const role of ["compactionSummary", "branchSummary"]) {
    assert.equal(projectionHasCompaction(entries, [{ message: { role } }]), true);
  }
  assert.deepEqual(entries, before);
});

test("grouping and inventory keep paired results, shared source protection and active work", () => {
  const entries = [
    { sourceId: "a", message: assistant("summary\n[shadow:fold:abc]\n<penro_directory>\n...") },
    { sourceId: "b", message: call("read") },
    { sourceId: "c", message: result("read") },
    { sourceId: "c", message: assistant("same source as a tool result") },
    { sourceId: "d", message: { role: "user", content: "next" } },
    { sourceId: "e", message: assistant("active 🙂") },
    { sourceId: "f", message: call("read") },
    { sourceId: "g", message: result("write") },
  ];
  const items = itemsFromProjection(entries);
  const before = structuredClone(items);
  const groups = groupsOf(items, undefined, ctx);
  const expected = legacyFold.groupsOf(items);
  assert.deepEqual(groups, expected);
  assert.equal(activeUser(groups), "rd");
  assert.equal(prefixKey(groups, ctx), legacyFold.prefixKey(expected));
  assert.deepEqual(inventoryContext(groups), legacyPolicy.inventoryContext(expected));
  const safe = [...safeFoldGroups(groups, () => true)];
  assert.deepEqual(safe.map(group => group.id), ["xa", "re"]);
  assert.deepEqual(safe, [...legacyPolicy.safeFoldGroups(expected, () => true)]);
  assert.deepEqual(items, before);
});

test("the archive limit excludes oversized work from relief but not active token pressure", () => {
  const items = [{ sourceId: "a", message: assistant("active") }];
  const limit = LIMITS.RECALL_MAX_BYTES;
  const events = [];
  const measure = bytes => groupsOf(items, event => events.push(event), { byteLength: () => bytes });
  assert.equal(measure(limit)[0].archivable, true);
  const groups = measure(limit + 1);
  assert.equal(groups[0].archivable, false);
  assert.deepEqual(events, [{ event: "fold_excluded", reason: "archive_limit", id: "ra", bytes: limit + 1, limit }]);
  assert.equal(safeFoldGroups(groups, () => true).size, 0);
  assert.ok(inventoryContext(groups).activeTotalTokens > 0);
});

test("solo maintenance calls require the expected phase, a clean result and no other pending call", () => {
  const name = "live_compact_context";
  const make = (...messages) => groupsOf(messages.map((message, i) => ({ sourceId: String(i), message })), undefined, ctx);
  const open = make(call(name));
  const closed = make(call(name), result(name));
  assert.equal(soloCall(open, "call"), open[0]);
  assert.equal(soloCall(closed, "call", true), closed[0]);
  assert.throws(() => soloCall(closed, "call"), /Fold must be called alone/);
  assert.throws(() => soloCall(make(call("read"), call(name)), "call"), /Fold must be called alone/);
  const failed = make(call(name), { ...result(name), isError: true });
  assert.throws(() => soloCall(failed, "call", true), /Fold must be called alone/);
});

test("all 19 estimator fields follow legacy feedback, discounting and compaction for each preset", () => {
  assert.equal(resolvePreset(), "latest");
  assert.equal(resolvePreset("vnext"), "latest");
  assert.throws(() => resolvePreset("invalid"), /Unknown preset/);
  for (const preset of ["latest", "paper-v1", "experimental"]) {
    const est = new SessionEstimators(preset);
    const expected = new LegacyEstimators(preset);
    assert.equal(Object.keys(est).length, 19);
    assert.deepEqual({ ...est }, { ...expected });
    for (const bank of [est, expected]) {
      const registered = bank.registerOffload();
      for (let i = 0; i < 25; i++) {
        bank.observeStep(i * 13000, 12000);
        bank.observeOffload(i % 3 === 0);
      }
      bank.registerReread(registered);
      bank.observeReuse(5);
      bank.observeReuse(3, true);
      bank.observeReuse(1, true);
      bank.onUserTurn();
      bank.observeCompaction({ kind: "append", removedTokens: 14000, summaryTokens: 900 });
      bank.observeCompaction({ kind: "fold", pool: "done", removedTokens: 5000, summaryTokens: 650 });
    }
    assert.deepEqual({ ...est }, { ...expected });
    assert.equal(est.getOffloadPrior(), expected.getOffloadPrior());
    assert.deepEqual(est.getStepStats(), expected.getStepStats());
    assert.equal(est.expectedFoldOut(4000, true), expected.expectedFoldOut(4000, true));
  }
});

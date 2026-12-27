import assert from "node:assert/strict";
import test from "node:test";
import * as legacy from "../src/penro-fold.js";
import { sha256 } from "../src/shadow.mjs";
import { groupsOf } from "../src/core/inventory/groups.js";
import { archivePlans, foldDrafts, makeGrant, planFold, planUrgentWork } from "../src/core/policy/fold-plan.js";
import { cue } from "../src/core/policy/notice.js";

const ctx = { byteLength: Buffer.byteLength, hash: sha256, ids: { uuid: () => "a".repeat(8) } };
const tier = { preset: "latest", fidelityContract: true };

function fixture() {
  const items = ["000001", "000002", "000003"].map(sourceId => ({
    sourceId, message: { role: "assistant", content: [{ type: "text", text: "work ".repeat(600) }] },
  }));
  items.push({ sourceId: "user", message: { role: "user", content: "next" } },
    { sourceId: "active", message: { role: "assistant", content: [
      { type: "toolCall", id: "call", name: "live_compact_context" },
    ] } });
  const groups = groupsOf(items, undefined, ctx);
  const ids = groups.slice(0, 3).map(g => g.id);
  const decision = { authorizedIds: ids, authorizedWorkIds: ids, authorizedSummaryIds: [] };
  const grant = makeGrant(groups, decision, tier, undefined, undefined, undefined, ctx);
  return { groups, grant, decision };
}

test("fold grants match the previous notice and refuse to reuse stale fingerprints", () => {
  const { groups, grant, decision } = fixture();
  assert.equal(cue("<x>\t  text"), "x text");
  assert.equal(cue("x".repeat(63) + "😀"), "x".repeat(63));
  assert.deepEqual(grant, legacy.makeGrant(groups, decision, tier));
  assert.match(grant.notice, /r000001\.\.r000003/);
  groups[1].messages[0].content[0].text = "changed";
  const retry = makeGrant(groups, decision, tier, grant, undefined, undefined, ctx);
  assert.deepEqual(retry, legacy.makeGrant(groups, decision, tier, grant));
  assert.deepEqual([...retry.spans.keys()], ["r000001"]);
  assert.throws(() => planFold(groups, grant, [{ start_id: "r000001..r000003", text: null }], ctx),
    /r000002 \(stale group\)/);
});

test("fold ranges keep the original error order for ambiguous, reversed, overlapping and protected edits", () => {
  const { groups, grant } = fixture();
  const change = (start_id, text = null) => ({ start_id, text });
  for (const changes of [
    [], Array(9).fill(change("r000001")), [change("r000001..")],
    [{ ...change("r000001..r000002"), end_id: "r000002" }], [change("r000003..r000001")],
    [change("r000001..r000002"), change("r000002")], [change("r000001"), change("r000003")],
    [change("ractive")], [change("r000001", "[shadow:fold:abc]")], [change("r000001", " ")],
  ]) {
    let message;
    assert.throws(() => legacy.planFold(groups, grant, changes), error => {
      message = error.message;
      return true;
    });
    assert.throws(() => planFold(groups, grant, changes, ctx), { message });
  }
});

test("fold plans preserve ordered merge links, archive payloads, checksums and final source checks", () => {
  const { groups, grant } = fixture();
  const before = structuredClone({ groups, grant });
  const changes = [{ start_id: "r000001", text: null }, { start_id: "r000002..r000003", text: "Done." }];
  const expected = legacy.planFold(groups, grant, changes);
  const uuids = expected.map(plan => plan.target.slice("fold:".length));
  const plans = planFold(groups, grant, changes, { ...ctx, ids: { uuid: () => uuids.shift() } });
  assert.deepEqual(plans, expected);
  assert.ok(plans[1].summary.includes(expected[0].target + ":catalog"));
  assert.throws(() => archivePlans(plans, { releaseShadow: false }, ctx), /Unavailable session archive/);
  const { records, plans: prepared } = archivePlans(plans, { releaseShadow: true }, ctx);
  assert.equal(records.length, 2);
  for (const [i, { target, messages, ...rest }] of expected.entries()) {
    const text = JSON.stringify(messages);
    assert.deepEqual(records[i], {
      targetId: target, toolCallId: target, toolName: "live_compact_context", archiveKind: "fold", text,
    });
    assert.deepEqual(prepared[i], { target, ...rest, checksum: sha256(text) });
  }
  assert.deepEqual(foldDrafts(prepared, groups), legacy.foldDrafts(expected, groups));
  assert.throws(() => foldDrafts(prepared, groups.slice(1)), /Stale fold source/);
  assert.throws(() => foldDrafts(prepared, [...groups, groups[0]]), /Protected fold source/);
  assert.deepEqual({ groups, grant }, before);
  assert.deepEqual(plans, expected);
});

test("urgent fold pricing resumes a growing projection without skipping a protected boundary", () => {
  const { groups } = fixture();
  const memo = { runs: new Map(), views: new Map() };
  const est = { expectedSummaryOut: () => 80 };
  for (const end of [1, 2, 3, 1]) {
    const work = groups.slice(0, end);
    const result = planUrgentWork(groups, work, est, [], tier, memo, ctx);
    assert.deepEqual(result, legacy.planUrgentWork(groups, work, est, [], tier));
    assert.equal(result.work.length, end);
  }
});

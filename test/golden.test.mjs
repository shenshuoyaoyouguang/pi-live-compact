import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { readExpected, replayTranscript } from "./support/golden-host.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "golden");
const scenarios = readdirSync(root, { withFileTypes: true }).filter(entry => entry.isDirectory())
  .map(entry => entry.name).sort();

assert.equal(scenarios.length, 10, "P0-1 必须包含 8 个主场景与 2 个现状基线夹具");

for (const name of scenarios) {
  test(`golden 离线回放：${name}`, async () => {
    const directory = join(root, name);
    const actual = await replayTranscript(directory);
    const expected = readExpected(directory);
    assert.deepStrictEqual(actual, expected);

    const { returns, trace } = expected;
    if (name === "l1-archive" || name === "fork" || name === "persist-probe-missing") {
      assert.match(returns.at(-1)?.content?.[0]?.text ?? "", /\[shadow:ingress:fixture-read\]/);
      assert.ok(trace.some(event => event.event === "ingress"));
    }
    if (name === "l2-small-cut") {
      assert.deepStrictEqual(returns.at(-1)?.entries?.map(entry => entry.targetId), ["resold-1", "resold-2"]);
      assert.ok(trace.some(event => event.event === "cut" && event.result === "proposed"));
    }
    if (name === "l2-cache-rewrite") {
      assert.equal(returns.at(-1), null);
      assert.ok(trace.some(event => event.event === "turn" && event.reason === "cache_rewrite"));
    }
    if (name === "l3-invite-fold-confirm") {
      assert.match(returns[1]?.messages?.at(-1)?.content ?? "", /<live_compact_notice>/);
      assert.match(returns[2]?.details?.queued?.[0] ?? "", /^fold:<uuid>$/);
      assert.ok(returns[3]?.entries?.some(entry => entry.type === "context_edit"));
      assert.match(returns[3].entries[0].replacement.content[0].text, /<penro_directory>/);
    }
    if (name === "native-compaction-let-through") {
      assert.equal(returns[1], null);
      assert.ok(trace.some(event => event.event === "turn" && event.reason === "after_compact"));
    }
    if (name === "owner-handoff") {
      assert.ok(trace.some(event => event.event === "ownership" && event.owner === "billion"));
      assert.equal(returns.at(-1), null);
    }
    if (name === "append-only-protection") {
      assert.equal(returns.at(-1), null);
      assert.ok(trace.some(event => event.event === "append_only" && event.reason === "protected-replay"));
    }
    if (name === "unsupported-permanent") {
      assert.equal(trace.filter(event => event.event === "unsupported_host").length, 1);
      assert.ok(returns.slice(1).every(value => value === null));
    }
  });
}

import assert from "node:assert/strict";
import { posix, win32 } from "node:path";
import test from "node:test";
import { cutSettings, resolveL2Config } from "../src/app/config.js";
import { batchCost, messageTokens } from "../src/core/model/message-tokens.js";
import { estimateTokens, safeSliceEnd, safeSliceStart, tokenQuarters } from "../src/core/model/tokens.js";
import { cardText, temporaryOutputPath } from "../src/core/planner/cards.js";
import { applyShadowGate, planCuts, selectCuts } from "../src/core/planner/l2.js";

test("token quarters count supplementary Han once and keep fractional costs", () => {
  assert.equal(tokenQuarters(""), 0);
  assert.equal(tokenQuarters("aé"), 2);
  assert.equal(tokenQuarters("𠀀"), 6);
  assert.equal(tokenQuarters("😀"), 2);
  assert.equal(tokenQuarters("\ud800x\udc00"), 3);
  assert.equal(tokenQuarters("a𠀀😀汉"), 15);
  assert.equal(estimateTokens("a𠀀😀汉"), 4);
});

test("safe slices preserve surrogate pairs at both boundaries", () => {
  const value = "a𠀀b";
  for (const [size, start, end] of [
    [-1, "", ""], [0, "", ""], [1, "a", "b"], [2, "a", "b"],
    [3, "a𠀀", "𠀀b"], [4, value, value], [5, value, value],
  ]) {
    assert.equal(safeSliceStart(value, size), start);
    assert.equal(safeSliceEnd(value, size), end);
  }
  assert.equal(safeSliceStart("😀", 1), "");
  assert.equal(safeSliceEnd("😀", 1), "");
});

test("cards include only normalized paths below the injected temporary directory", () => {
  for (const [path, tmpDir] of [[posix, "/tmp"], [win32, "C:\\temp"]]) {
    const ctx = { paths: { ...path, tmpDir } };
    const pathInTemp = path.join(tmpDir, "out.txt");
    const fullOutputPath = tmpDir + path.sep + "sub" + path.sep + ".." + path.sep + "out.txt";
    assert.equal(temporaryOutputPath(fullOutputPath, ctx), pathInTemp);
    assert.ok(cardText({ text: "done", fullOutputPath }, ctx).includes(JSON.stringify(pathInTemp)));
    for (const invalid of [tmpDir, tmpDir + "-other", "relative", pathInTemp + "\n", pathInTemp + "\0"]) {
      assert.equal(temporaryOutputPath(invalid, ctx), undefined);
    }
  }
});

test("batch pricing counts retained images and the shared suffix once", () => {
  const items = [{}, { message: { role: "assistant", content: "abcd" } }, {},
    { message: { role: "user", content: "abcdefgh" } }];
  const cuts = [
    { index: 0, tokens: 1000, cardTokens: 300, images: [{ type: "image" }] },
    { index: 2, tokens: 1000, cardTokens: 400, images: [] },
  ];
  assert.deepEqual(batchCost(items, cuts, 1), {
    reason: "cache_rewrite", tails: new Map([[2, 2], [0, 403]]), tailTokens: 403,
    netSaved: 1300, rewriteTokens: 1903, maxRewriteRatio: 1,
  });
  assert.equal(messageTokens({ role: "toolResult", content: [{ type: "image" }] }), 1200);
  assert.equal(messageTokens({ role: "unknown" }), Infinity);
});

const items = [
  { message: { role: "assistant", content: [{ type: "toolCall", id: "call" }] } },
  { sourceId: "output", message: { role: "toolResult", toolCallId: "call", content: "x".repeat(8000) } },
  { message: { role: "user", content: "next" } },
];
const options = { totalTokens: 48000, contextWindow: 200000 };
function context(env = {}) {
  return { config: { l2: resolveL2Config(env, options) } };
}

test("guarded user spans distinguish default retention from explicit settings", () => {
  assert.deepEqual(selectCuts(items, options, context()).map(cut => cut.targetId), ["output"]);
  assert.deepEqual(selectCuts(items, { ...options, settings: cutSettings({}) }, context()), []);
  for (const env of [
    { PI_LIVE_COMPACT_KEEP_ROUNDS: "3" },
    { PI_LIVE_COMPACT_KEEP_ROUNDS: "invalid" },
    { PI_LIVE_COMPACT_KEEP_TOKENS: "1" },
  ]) {
    assert.deepEqual(selectCuts(items, options, context(env)), []);
  }
});

test("only a required, available backup below pressure gets a turn preflight quote", () => {
  const ctx = context();
  const candidates = selectCuts(items, options, ctx);
  const turn = {
    isTurn: true, usage: { tokens: options.totalTokens }, pressureTokens: ctx.config.l2.pressureTokens,
    releaseShadow: true, requireBackup: true,
  };
  for (const override of [
    { isTurn: false }, { releaseShadow: false }, { requireBackup: false }, { pressureTokens: options.totalTokens },
  ]) {
    const result = planCuts(items, candidates, { ...turn, ...override }, ctx);
    assert.equal(result.planned, candidates);
    assert.equal(result.quote, false);
  }
  const paths = { archivePathFor: id => "/shadow/" + id };
  const result = planCuts(items, candidates, turn, { ...ctx, paths });
  assert.equal(result.preflight, true);
  assert.match(result.planned[0].cardText, /\/shadow\/output/);
  assert.deepEqual(result.quote, batchCost(items, result.planned, 8));
  const lowRatio = context({ PI_LIVE_COMPACT_MAX_REWRITE_RATIO: "0.01" });
  assert.equal(planCuts(items, candidates, turn, { ...lowRatio, paths }).reason, "cache_rewrite");
});

test("storage results exclude mismatches and gate unavailable backups", () => {
  const cuts = [{ targetId: "a" }, { targetId: "b" }, { targetId: "c" }];
  const backups = [{ status: "mismatch" }, { status: "unavailable" }, { status: "stored" }];
  assert.deepEqual(applyShadowGate(cuts, backups, true).map(cut => cut.targetId), ["c"]);
  assert.deepEqual(applyShadowGate(cuts, backups, false).map(cut => cut.targetId), ["b", "c"]);
});

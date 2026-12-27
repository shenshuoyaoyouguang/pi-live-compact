import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { planIngress } from "../src/core/planner/l1.js";
import {
  compactionRoom, deferStaleThreshold, hasRoom, phantomLengthThreshold, reserveTokens, shouldCancelCompaction,
} from "../src/core/planner/compact-guard.js";
import * as legacy from "../src/pi-compaction.js";

const ctx = { byteLength: Buffer.byteLength };
const settings = { ingressOffload: true, ingressMinTokens: 0 };
const state = { releaseShadow: true };
const controller = {
  policy: { getCarrySteps: () => 10, getOffloadPrior: () => 0.9 },
  rates: [1, 1, 1], latest: 977000, settings: { preset: "latest" }, room: 3000,
};
const tool = (text, extra) => ({
  toolName: "read", toolCallId: "a", content: [{ type: "text", text }], isError: false, touchesVault: false, ...extra,
});

test("L1 reproduces the golden preview body, shadow marker, final instruction and measured saving", () => {
  const fixture = name => readFileSync(new URL("./fixtures/golden/l1-archive/" + name, import.meta.url), "utf8");
  const { event } = JSON.parse(fixture("events.jsonl").trim().split("\n")[1]);
  const expected = JSON.parse(fixture("returns.json"));
  const before = structuredClone(event);
  const plan = planIngress({ ...event, touchesVault: false }, ctx, state, controller, settings, assert.fail);
  assert.deepEqual(plan.replacement, expected.returns[1]);
  assert.deepEqual(plan.log, { event: "ingress", target: "ingress:fixture-read", savedTokens: expected.trace[0].savedTokens });
  assert.equal(plan.archive.text, event.content[0].text);
  assert.equal(plan.archive.targetId, plan.log.target);
  const lines = plan.replacement.content[0].text.split("\n");
  assert.equal(lines[0], "z".repeat(1500));
  assert.equal(lines.at(-2), "[shadow:ingress:fixture-read]");
  assert.equal(lines.at(-1), "[Live Compact ingress preview: 1 lines, ~12001 tokens. Use live_compact_context read ingress:fixture-read#L1-L120 or find with query.]");
  assert.deepEqual(event, before);
});

test("L1 filters vault access, unsafe inputs and skipped sessions before constructing a replacement", () => {
  const text = "a".repeat(48001);
  for (const extra of [
    { touchesVault: true }, { toolCallId: "../a" }, { parentToolCallId: "p" }, { structuredContent: {} },
    { toolName: "write" }, { content: [{ type: "image" }] }, { content: [{ type: "text", text: text + "\ud800" }] },
  ]) assert.equal(planIngress(tool(text, extra), ctx, state, controller, settings), undefined);
  for (const extra of [{ frozen: true }, { enabled: false }, { releaseShadow: false }]) {
    assert.equal(planIngress(tool(text), ctx, { ...state, ...extra }, controller, settings), undefined);
  }
  assert.equal(planIngress(tool(text.slice(1)), ctx, state, controller, settings), undefined);
  const event = tool(JSON.stringify(["first", text, "last"]), { structuredContent: "original" });
  const { replacement } = planIngress(event, ctx, state, controller, settings);
  assert.equal(replacement.structuredContent, "original");
  assert.ok(replacement.content[0].text.startsWith('JSON array (3)\nFirst: "first"\nLast: "last"\n'));
});

test("L1 asks for a guard only on the unpriced append-only pressure path", () => {
  const event = tool("x".repeat(20000), { toolName: "bash", details: { exitCode: 0 } });
  const plan = (extra, guarded) => planIngress({ ...event, ...extra }, ctx, state, controller, settings, guarded);
  for (const extra of [{ isError: true }, { details: { exitCode: 1 } }, { details: { timedOut: true } }]) {
    assert.equal(plan(extra, assert.fail), undefined);
  }
  assert.equal(plan({}, () => false), undefined);
  const result = plan({}, () => "protected-replay");
  assert.equal(result.log.reason, "append-only-pressure");
  assert.ok(result.log.savedTokens > 0);
  assert.ok(Math.ceil(result.replacement.content[0].text.length / 4) < controller.room);
});

test("reserve and remaining room keep the legacy override, invalid reserve and stale window rules", () => {
  const model = { provider: "pi", id: "chat", contextWindow: 100000 };
  for (const value of [0, 3000, -2, 0.2, undefined]) {
    const settings = { compaction: { reserveTokens: 5000, modelOverrides: { "pi/chat": { reserveTokens: value } } } };
    assert.equal(reserveTokens(model, settings), legacy.reserveTokens(model, settings));
    for (const contextWindow of [100000, 80000]) {
      const usage = { tokens: 94000, contextWindow };
      assert.equal(compactionRoom(model, settings, usage), legacy.compactionRoom(model, settings, usage));
    }
  }
});

test("threshold cancellation checks both receipt and phantom length routes against the active reserve", () => {
  const penro = { receipts: new Set(["a"]), window: 2000, reserve: 16384 };
  const receipt = { role: "assistant", usage: {}, content: [{ type: "toolCall", name: "live_compact_context", id: "a" }] };
  const phantom = { role: "assistant", stopReason: "length", content: [{ type: "text", text: "short" }] };
  const event = {
    reason: "threshold", model: { contextWindow: 40000 }, branchEntries: [{ message: receipt }],
    messages: [{ role: "user", content: [{ type: "image" }] }], hostSettings: { reserveTokens: 10000 },
  };
  assert.equal(shouldCancelCompaction(event, penro), true);
  assert.equal(shouldCancelCompaction({ ...event, preparation: { settings: { reserveTokens: 37000 } } }, penro), false);
  assert.equal(shouldCancelCompaction({ ...event, branchEntries: [...event.branchEntries, { type: "compaction" }] }, penro), false);
  assert.equal(shouldCancelCompaction({ ...event, messages: [phantom], branchEntries: [] }, penro), true);
  assert.equal(shouldCancelCompaction({ ...event, messages: [phantom], reason: "overflow" }, penro), false);
  assert.equal(deferStaleThreshold(event, penro.receipts), legacy.deferStaleThreshold(event, penro.receipts));
  for (const messages of [event.messages, [phantom], [{ ...phantom, content: [{ type: "thinking", thinking: "x".repeat(1000) }] }]]) {
    for (const reserve of [0, 37000, Infinity]) {
      assert.equal(hasRoom(messages, 40000, reserve), legacy.hasRoom(messages, 40000, reserve));
      assert.equal(phantomLengthThreshold(messages, 40000, reserve), legacy.phantomLengthThreshold(messages, 40000, reserve));
    }
  }
});

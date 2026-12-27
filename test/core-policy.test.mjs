import assert from "node:assert/strict";
import test from "node:test";
import { resolvePresetFromEnv } from "../src/app/config.js";
import { PolicyController } from "../src/core/policy/decide.js";
import {
  policySettings, resolveModelConservatism, resolvePreset, resolvePriceRates, resolvePricingCliff,
} from "../src/core/policy/pricing.js";
import * as legacy from "../src/penro-policy.js";
import { settings } from "../src/penro-route.js";

test("preset selection trims the environment in the app and preserves core validation", () => {
  for (const env of [
    {},
    { PENRO_PRESET: " experimental " },
    { PI_LIVE_COMPACT_PRESET: "  ", PENRO_PRESET: "paper-v1" },
    { PI_LIVE_COMPACT_PRESET: " vnext ", PENRO_PRESET: "experimental" },
  ]) {
    assert.equal(resolvePresetFromEnv(env), settings(env).preset);
  }
  assert.equal(resolvePreset(), "latest");
  assert.equal(resolvePreset("vnext"), "latest");
  assert.throws(() => resolvePreset(" latest "), /Unknown preset/);
  assert.throws(() => resolvePresetFromEnv({ PI_LIVE_COMPACT_PRESET: "bad", PENRO_PRESET: "latest" }), /Unknown preset/);
});

test("policy pricing preserves model snapshots, host overrides and preset-specific settings", () => {
  const host = { input: 5, cacheRead: 4, output: 6 };
  for (const model of ["OpenAI/GPT-5.4-2026-01-02", "step-5", "tencent-hy4", "deepseek-flash", "unknown"]) {
    for (const [rates, cost] of [[undefined, undefined], [undefined, host], [[3, 2, 1], host]]) {
      assert.deepEqual(resolvePriceRates(model, rates, cost), legacy.resolvePriceRates(model, rates, cost));
    }
    assert.equal(resolvePricingCliff(model), legacy.resolvePricingCliff(model));
    for (const preset of ["paper-v1", "latest", "experimental"]) {
      assert.deepEqual(policySettings({ model, preset }), legacy.policySettings({ model, preset }));
      assert.deepEqual(resolveModelConservatism(model, "auto", preset),
        legacy.resolveModelConservatism(model, "auto", preset));
    }
  }
  assert.throws(() => resolvePriceRates("unknown", [0, 0, 0]), /Invalid priceRates/);
});

test("decisions, rents and estimators track legacy through quiet, cliff and urgent turns", () => {
  const nodes = Object.freeze([
    { id: "x1", kind: "summary", tokens: 6000, complete: true },
    { id: "x2", kind: "summary", tokens: 6000, complete: true },
    { id: "r1", kind: "work", tokens: 80000, complete: true },
    { id: "u", kind: "user", tokens: 100, complete: true },
    { id: "r2", kind: "work", tokens: 1000, complete: true },
  ].map(Object.freeze));
  for (const preset of ["paper-v1", "latest", "experimental"]) {
    const cfg = { usableWindow: 1000000, rates: [2.5, 0.25, 15], cliff: 272000, preset };
    const core = new PolicyController(cfg), old = new legacy.PolicyController(cfg);
    const state = policy => ({ ...policy, est: { ...policy.est } });
    for (const [tokens, options] of [
      [90000, { quiet: true }], [271000, {}], [999999, { deferNotice: true }], [1000000, { allowUrgent: false }],
    ]) {
      const decision = core.decide(nodes, tokens, options);
      const expected = old.decide(nodes, tokens, options);
      assert.deepEqual(decision, expected);
      assert.deepEqual(state(core), state(old));
      if (options.deferNotice) {
        core.onNoticeDelivered(decision);
        old.onNoticeDelivered(expected);
        assert.deepEqual(state(core), state(old));
      }
    }
  }
});

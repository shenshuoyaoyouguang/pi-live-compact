import assert from "node:assert/strict";
import { join } from "node:path";
import { mock } from "node:test";
import { fileURLToPath } from "node:url";
import { PolicyController } from "../src/penro-policy.js";
import { PenroSessionController } from "../src/penro-session.js";
import { readExpected, replayTranscript } from "./support/golden-host.mjs";

// Keep the P0 cohort fixed when other scenarios are added later.
const root = fileURLToPath(new URL("./fixtures/golden/", import.meta.url));
const scenarios = [
  "append-only-protection", "fork", "l1-archive", "l2-cache-rewrite", "l2-small-cut",
  "l3-invite-fold-confirm", "native-compaction-let-through", "owner-handoff",
  "persist-probe-missing", "unsupported-permanent",
];

async function measure(name) {
  const directory = join(root, name);
  // Both spies call the original methods, including their state transitions.
  const configure = mock.method(PenroSessionController.prototype, "configure");
  const decide = mock.method(PolicyController.prototype, "decide");
  try {
    const actual = await replayTranscript(directory);
    assert.deepStrictEqual(actual, readExpected(directory), name);
    // A session can be configured many times. Count its final counters once.
    const sessions = new Set(configure.mock.calls.map(call => call.result));
    const counters = { saved: 0, offloads: 0, cuts: 0, folds: 0, native: 0 };
    for (const session of sessions) {
      for (const key of Object.keys(counters)) counters[key] += session.stats[key];
    }
    return {
      name, counters, trace: actual.trace,
      modes: decide.mock.calls.map(call => call.result.mode),
    };
  } finally {
    decide.mock.restore();
    configure.mock.restore();
  }
}

function counts(keys) {
  const histogram = Object.create(null);
  for (const key of keys) histogram[key] = (histogram[key] ?? 0) + 1;
  return histogram;
}

function summarize(runs) {
  const trace = runs.flatMap(run => run.trace);
  const modes = runs.flatMap(run => run.modes);
  const reasons = trace.filter(e => e.reason).map(e => e.event + "." + e.reason);
  const total = key => runs.reduce((sum, run) => sum + run.counters[key], 0);
  const batches = trace.filter(e => e.event === "turn" || e.event === "settle");
  const proposed = batches.filter(e => e.accepted > 0);
  return {
    savedTokens: total("saved"), offloads: total("offloads"),
    rewriteProposed: proposed.length,
    proposedCuts: proposed.reduce((sum, e) => sum + e.accepted, 0),
    proposedTokens: proposed.reduce((sum, e) => sum + e.netSaved, 0),
    rewriteDeferred: batches.filter(e => e.reason === "cache_rewrite").length,
    rewriteConfirmed: trace.filter(e => e.event === "local_prune").length,
    cuts: total("cuts"), folds: total("folds"),
    native: total("native"), cancelled: trace.filter(e => e.event === "defer_threshold").length,
    decideModes: counts(modes), reasons: counts(reasons),
  };
}

// The host scopes process.env to one replay at a time.
const runs = [];
for (const name of scenarios) {
  const run = await measure(name);
  console.log(name, JSON.stringify(summarize([run])));
  runs.push(run);
}
console.log("total", JSON.stringify(summarize(runs)));

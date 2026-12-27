import { batchCost } from "../model/message-tokens.js";
import { isCard, textOf } from "../model/messages.js";
import { estimateTokens } from "../model/tokens.js";
import { isToolFailure, renderCut } from "./cards.js";

export const POINTER_TOKENS = 32000;
export const URGENT_TOKENS = 48000;
export const BIG_GATE = 650000;

function toolCallsOf(message) {
  if (!message || message.role !== "assistant" || !Array.isArray(message.content)) return [];
  return message.content.filter((block) => block && block.type === "toolCall" && block.id);
}

export function roundsFromProjection(entries) {
  const rounds = [];
  let current = null;
  entries.forEach((entry, index) => {
    const message = entry.message;
    if (!message) return;
    if (message.role === "assistant" && toolCallsOf(message).length) {
      if (current) rounds.push(current);
      current = { start: index, end: index, results: [], calls: toolCallsOf(message) };
      return;
    }
    if (message.role === "toolResult" && current) {
      current.results.push({ ...entry, index });
      current.end = index;
      return;
    }
    if (message.role === "user" || message.role === "assistant" || isCard(message.content)) {
      if (current) {
        rounds.push(current);
        current = null;
      }
    }
  });
  if (current) rounds.push(current);
  return rounds;
}

function resultView(entry) {
  const message = entry.message;
  const text = textOf(message.content);
  const images = Array.isArray(message.content)
    ? message.content.filter((block) => block?.type === "image")
    : [];
  return {
    targetId: entry.sourceId,
    toolCallId: message.toolCallId || "",
    toolName: message.toolName || "",
    fullOutputPath: message.details?.fullOutputPath || message.details?.full_output_path,
    text,
    images,
    tokens: estimateTokens(text),
    isError: isToolFailure(text, message.isError === true),
    card: isCard(text),
    index: entry.index,
  };
}

export function shouldDrain(totalTokens, drain = false, startTokens = URGENT_TOKENS) {
  return drain === true || (typeof totalTokens === "number" && totalTokens >= startTokens);
}

export function lastUserIndex(entries) {
  let found = -1;
  entries.forEach((entry, index) => {
    if (entry.message?.role === "user") found = index;
  });
  return found;
}

function retainedRounds(rounds, keepRounds, keepTokens) {
  const maximum = Math.min(rounds.length, keepRounds);
  if (!keepTokens) return maximum;
  let retained = 0;
  let tokens = 0;
  while (retained < maximum) {
    const round = rounds[rounds.length - retained - 1];
    tokens += round.results.reduce((sum, entry) => sum + estimateTokens(textOf(entry.message.content)), 0);
    if (retained > 0 && tokens > keepTokens) break;
    retained++;
  }
  return retained;
}

export function selectCuts(entries, options = {}, ctx) {
  const totalTokens = options.totalTokens ?? 0;
  const bigGate = options.bigGate ?? BIG_GATE;
  if (totalTokens >= bigGate) return [];
  if (!shouldDrain(totalTokens, options.drain, options.startTokens ?? URGENT_TOKENS)) return [];
  if (options.compacted === true && lastUserIndex(entries) < 0) return [];
  const settings = options.settings ?? ctx.config.l2.settings;
  const floor = entries.reduce((found, entry, index) => {
    const text = textOf(entry.message?.content);
    return entry.message?.role === "toolResult" && isCard(text) ? index : found;
  }, -1);
  const rounds = roundsFromProjection(entries);
  const finished = rounds.filter((round) => round.results.length > 0);
  const guardUserSpans = options.guardUserSpans ?? ctx.config.l2.guardUserSpans;
  const userIndices = entries.flatMap((entry, index) => entry.message?.role === "user" ? [index] : []);
  const guardAt = guardUserSpans > 0 && userIndices.length >= guardUserSpans
    ? userIndices[userIndices.length - guardUserSpans]
    : -1;
  const closed = guardAt < 0 ? finished : finished.filter((round) => round.end < guardAt);
  const explicitKeep = Boolean(options.settings || ctx.config.l2.keepRoundsConfigured || settings.keepTokens > 0);
  const retain = guardAt >= 0 && !explicitKeep ? 0 : retainedRounds(closed, settings.keepRounds, settings.keepTokens);
  const candidates = closed.slice(0, closed.length - retain);
  const cuts = [];
  for (const round of candidates) {
    if (round.end <= floor) continue;
    for (const entry of round.results) {
      if (entry.index <= floor) continue;
      const view = resultView(entry);
      if (!view.targetId || view.card || options.excluded?.has(view.targetId)) continue;
      if (view.tokens < settings.chunkMin) continue;
      if (view.isError && (!settings.cutFailed || view.tokens < settings.failedMin)) continue;
      const call = round.calls.find((candidate) => candidate.id === view.toolCallId);
      const cut = renderCut({
        ...view,
        pointer: view.tokens >= POINTER_TOKENS,
        callArguments: call?.arguments,
      }, undefined, undefined, ctx);
      if (cut) cuts.push(cut);
    }
  }
  return cuts;
}

// A reason ends evaluation. Otherwise the caller must check storage before
// pricing optional backups and any batch that lost candidates.
export function planCuts(items, candidates, {
  isTurn, usage, pressureTokens, releaseShadow, requireBackup, recallEnabled,
}, ctx) {
  const maxRewriteRatio = isTurn && usage.tokens < pressureTokens ? ctx.config.l2.maxRewriteRatio : 0;
  // Avoid writing and re-reading an entire deferred batch on every step.
  // A required backup has a deterministic path. Optional backups can fall
  // back to a different card, so price those after the storage check.
  const preflight = maxRewriteRatio > 0 && releaseShadow && requireBackup;
  const planned = preflight ? candidates.map(cut =>
    renderCut(cut, ctx.paths.archivePathFor(cut.targetId), { recallEnabled }, ctx)).filter(Boolean) : candidates;
  if (!planned.length) return { reason: "evaluated" };
  const quote = preflight && batchCost(items, planned, maxRewriteRatio);
  if (quote?.reason === "cache_rewrite") return quote;
  return { planned, preflight, quote, maxRewriteRatio };
}

export function applyShadowGate(cuts, backups, requireBackup = true) {
  const accepted = [];
  for (const [index, cut] of cuts.entries()) {
    const backup = backups[index];
    if (backup.status === "mismatch" || (requireBackup && backup.status === "unavailable")) continue;
    accepted.push({ ...cut, backup });
  }
  return accepted;
}

import { estimateTokens } from "./tokens.js";

// Pi converts non-chat entries to user messages. Include their framing and
// charge the same 4,800 characters per retained image as Pi's estimator.
export const IMAGE_TOKENS = 1200;
export function messageTokens(message) {
  const text = value => typeof value === "string" ? estimateTokens(value) : Infinity;
  try {
    switch (message?.role) {
      case "bashExecution": {
        if (message.excludeFromContext) return 0;
        const { command, output, truncated, fullOutputPath, fullOutputError, exitCode } = message;
        const status = message.cancelled ? 6 : exitCode == null || exitCode === 0 ? 0 : 8 + text(String(exitCode));
        const note = truncated ? 16 + text(fullOutputPath || fullOutputError || "") : 0;
        return 5 + text(command) + text(output ?? "") + status + note;
      }
      case "branchSummary":
      case "compactionSummary":
        return 28 + text(message.summary);
      case "user": case "assistant": case "system": case "toolResult":
      case "custom": case "customMessage":
        break;
      default:
        return Infinity;
    }
    let total = 0;
    if (message.role === "system") {
      for (const section of Object.values(message.sections ?? {})) if (section) total += text(section);
      if (message.toolsAdded) total += text(JSON.stringify(message.toolsAdded));
    }
    const { content } = message;
    if (typeof content === "string") return total + text(content);
    if (!Array.isArray(content)) return Infinity;
    for (const block of content) {
      switch (block?.type) {
        case "text": total += text(block.text); break;
        case "thinking": total += text(block.thinking); break;
        case "image": total += IMAGE_TOKENS; break;
        case "toolCall": total += text(block.name) + text(JSON.stringify(block.arguments)); break;
        default: return Infinity;
      }
    }
    return total;
  } catch {
    // An unserializable or unrecognized suffix cannot justify a cache rewrite.
    return Infinity;
  }
}

// Count the post-edit suffix once, from the first card through the tail.
export function batchCost(items, accepted, maxRewriteRatio) {
  // Images survive the cut, so they cost a rewrite but contribute no savings.
  const cards = new Map(accepted.map(cut => [cut.index, cut.cardTokens + cut.images.length * IMAGE_TOKENS]));
  const tails = new Map();
  let tokens = 0;
  for (let index = items.length - 1; index >= accepted[0].index; index--) {
    if (cards.has(index)) tails.set(index, tokens);
    tokens += cards.get(index) ?? messageTokens(items[index].message);
  }
  const netSaved = accepted.reduce((sum, cut) => sum + cut.tokens - cut.cardTokens, 0);
  const deferred = maxRewriteRatio > 0 && (!Number.isFinite(tokens) || tokens > maxRewriteRatio * netSaved);
  return { reason: deferred ? "cache_rewrite" : "evaluated", tails, tailTokens: tails.get(accepted[0].index),
    netSaved, rewriteTokens: tokens, maxRewriteRatio };
}

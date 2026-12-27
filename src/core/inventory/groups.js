// Derived from Penro Loop by Xiangjin Xie. Apache-2.0, see NOTICE and LICENSE-PENRO.
import { checkpointId } from "../archive/directory.js";
import { estimateTokens } from "../model/tokens.js";
import { LIMITS } from "../protocol.js";

const { RECALL_MAX_BYTES } = LIMITS;
export const calls = m => m?.role === "assistant" && Array.isArray(m.content)
  ? m.content.filter(b => b.type === "toolCall") : [];

export const archiveBytes = (messages, ctx) => ctx.byteLength(JSON.stringify(messages));

export function groupsOf(items, log, ctx) {
  const groups = [];
  for (let i = 0; i < items.length; i++) {
    const { message, sourceId } = items[i];
    const ids = [sourceId];
    const messages = [message];
    const tools = calls(message);
    const maintenance = tools.length > 0 && tools.every(c => c.name === "live_compact_context");
    const pending = new Map(tools.map(c => [c.id, c.name]));
    let complete = message.role === "assistant" && Array.isArray(message.content)
      && pending.size === tools.length && !["aborted", "error", "length"].includes(message.stopReason);
    if (message.role === "assistant") {
      while (items[i + 1]?.message.role === "toolResult") {
        const result = items[++i];
        const { toolCallId, toolName } = result.message;
        if (!toolCallId || pending.get(toolCallId) !== toolName || !pending.delete(toolCallId)) complete = false;
        ids.push(result.sourceId);
        messages.push(result.message);
      }
    }
    complete &&= pending.size === 0 && ids.every(Boolean) &&
      messages.every(m => Array.isArray(m.content) && !m.content.some(b => b.type === "image"));
    const kind = message.role === "user" ? "user" : checkpointId(message) ? "summary" : "work";
    const tokens = messages.reduce((sum, m) => sum + estimateTokens(typeof m.content === "string"
      ? m.content : (m.content ?? []).map(b => b.type === "text" ? b.text : JSON.stringify(b)).join("\n")), 0);
    const group = { id: (kind === "summary" ? "x" : "r") + sourceId, kind, ids, messages, complete, tokens, maintenance };
    // Completion controls pairing and search. Only archivable groups can
    // supply relief, but the entire projection still contributes pressure.
    if (complete && !maintenance) {
      group.archiveBytes = archiveBytes(messages, ctx);
      group.archivable = group.archiveBytes <= RECALL_MAX_BYTES;
      if (!group.archivable) log?.({ event: "fold_excluded", reason: "archive_limit",
        id: group.id, bytes: group.archiveBytes, limit: RECALL_MAX_BYTES });
    }
    groups.push(group);
  }
  return groups;
}

export const activeUser = groups => groups.findLast(g => g.kind === "user")?.id;

export function soloCall(groups, callId, completed = false) {
  const group = groups.at(-1);
  const outer = calls(group?.messages[0]);
  if (!callId || outer.length !== 1 || outer[0].id !== callId || outer[0].name !== "live_compact_context" ||
      group.messages.length !== (completed ? 2 : 1) ||
      (completed && (!group.complete || group.messages[1].isError)) ||
      groups.slice(0, -1).some(g => !g.complete && calls(g.messages[0]).length && g.messages.length <= calls(g.messages[0]).length)) {
    throw Error("Fold must be called alone");
  }
  return group;
}

// Compare the complete visible prefix, including intervening users, before commit.
export const prefixKey = (groups, ctx) => ctx.hash(JSON.stringify(groups.map(g => [g.ids, g.messages])));

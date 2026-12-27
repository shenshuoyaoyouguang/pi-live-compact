// Derived from Penro Loop by Xiangjin Xie. Apache-2.0, see NOTICE and LICENSE-PENRO.
import { calls } from "../inventory/groups.js";
import { textOf } from "../model/messages.js";
import { safeSliceStart } from "../model/tokens.js";
import { fidelityContract } from "./pricing.js";

export function cue(text) {
  // Usually the first 128 characters already supply the entire title.
  const clean = value => value.replace(/[<>]/g, "").replace(/\s+/g, " ");
  const prefix = clean(text.slice(0, 128));
  return safeSliceStart(prefix.length > 64 || text.length <= 128 ? prefix : clean(text), 64);
}
export const fingerprint = (group, ctx) => ctx.hash(JSON.stringify([group.ids, group.messages]));

export function groupTitle(group) {
  return cue(calls(group.messages[0])[0]?.name ?? textOf(group.messages[0].content));
}

export function noticeEntry(first, last, tokens, title) {
  const ids = first === last ? first.id : first.id + ".." + last.id;
  return `${ids} (${tokens} tokens, ${first.kind}${title ? ": " + title : ""})`;
}

export function renderNotice(entries, { work, summaries, tail }, decision, tier) {
  return [
    "<live_compact_notice>",
    "Completed ranges: " + entries + ".",
    "Protected tail: " + (tail ?? "latest user request") + ".",
    "Each listed entry is a separate block. Never span across listed entries or user/protected turns.",
    ...(decision.urgent ? ["Low headroom. Fold now."] : []),
    ...(work ? ["Prefer one summary per completed block, using its full range. Use text:null to delete obsolete work."] : []),
    ...(summaries && !decision.revisionOnly ? [
      "Merge adjacent summaries in each xA..xB block into one current-state summary. Condense singletons individually.",
      "To merge disjoint summaries, use text:null on earlier ones and write merged state on the last.",
    ] : []),
    ...(summaries && decision.revisionOnly ? ["Only revise a single summary for a factual correction. No summary merges or deletions."] : []),
    "Call live_compact_context alone with action=fold, changes=[{start_id,end_id?,text}] in order. For A..B use start_id=A, end_id=B. For one ID omit end_id.",
    ...(summaries && tier.preset === "experimental" ? ["For one summary use correction:true to append a fact, or override:true to rewrite without shrinking."] : []),
    tier.fidelityContract ? fidelityContract : "Keep constraints, decisions, evidence, failures and next actions.",
    "</live_compact_notice>",
  ].join("\n");
}

// Derived from Penro Loop v1.2.0 by Xiangjin Xie (muzhi-xie/penro-loop).
// Apache-2.0, see NOTICE and LICENSE-PENRO. Adapted for DSH Live Compact.

// Pi edits a whole source entry. A tool result can share its source with
// another projected group even when the two group IDs differ. Independently
// selectable groups must never claim the same source.
export function safeFoldGroups(groups, eligible) {
  const protectedSources = new Set(), seen = new Set(), candidates = [];
  for (const group of groups) {
    const allowed = group.complete && !group.maintenance && group.kind !== "user" &&
      group.archivable !== false && eligible(group);
    if (allowed) candidates.push(group);
    for (const id of group.ids ?? [group.id]) {
      if (!allowed || seen.has(id)) protectedSources.add(id);
      seen.add(id);
    }
  }
  return new Set(candidates.filter(g => !(g.ids ?? [g.id]).some(id => protectedSources.has(id))));
}

export function inventoryContext(nodes) {
  let activeUserIdx = -1;
  for (let i = nodes.length - 1; i >= 0; i--) {
    if (nodes[i].kind === "user") {
      activeUserIdx = i;
      break;
    }
  }

  const completedNodes = [];
  const activeWorkNodes = [];
  const summaryNodes = [];
  let firstSummaryIdx = -1;
  let firstCompletedIdx = -1;

  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (!n.complete) continue;
    if (n.kind === "summary") {
      if (n.archivable === false) continue;
      summaryNodes.push(n);
      if (firstSummaryIdx < 0) firstSummaryIdx = i;
    } else if (n.kind === "work" && !n.maintenance) {
      if (activeUserIdx >= 0 && i < activeUserIdx) {
        if (n.archivable === false) continue;
        completedNodes.push(n);
        if (firstCompletedIdx < 0) firstCompletedIdx = i;
      } else {
        // Even work too large to archive occupies a step in the active timeline.
        activeWorkNodes.push(n);
      }
    }
  }

  let postSummarySuffixTokens = 0;
  if (firstSummaryIdx >= 0) {
    for (let i = firstSummaryIdx + 1; i < nodes.length; i++) {
      if (nodes[i].kind !== "summary" || nodes[i].archivable === false) postSummarySuffixTokens += nodes[i].tokens;
    }
  }

  // Kept non-work tokens (prior/active users, receipts, summaries) sitting after completedNodes[0]
  let postDoneNonWorkTokens = 0;
  const startNonWork = firstCompletedIdx >= 0 ? firstCompletedIdx + 1 : Math.max(0, activeUserIdx);
  for (let i = startNonWork; i < nodes.length; i++) {
    // Active work, including oversized groups, is already in activeTotalTokens.
    if (nodes[i].kind !== "work" || nodes[i].maintenance ||
        (i < activeUserIdx && nodes[i].archivable === false)) postDoneNonWorkTokens += nodes[i].tokens;
  }

  return {
    completedNodes,
    activeWorkNodes,
    summaryNodes,
    completedTokens: completedNodes.reduce((s, n) => s + n.tokens, 0),
    activeTotalTokens: activeWorkNodes.reduce((s, n) => s + n.tokens, 0),
    summaryTokens: summaryNodes.reduce((s, n) => s + n.tokens, 0),
    summaryCount: summaryNodes.length,
    postDoneNonWorkTokens,
    postSummarySuffixTokens,
  };
}

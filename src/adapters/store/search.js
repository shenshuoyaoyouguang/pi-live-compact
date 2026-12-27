import { Script, createContext } from "node:vm";

const MAX_MATCHES = 100;
const MAX_HIT_LINES = 5;
const MAX_PREVIEW_CHARS = 160;
export const RECALL_SCAN_MAX_BYTES = 64 * 1024 * 1024;
const regexMatchLines = new Script(`
  expression.lastIndex = 0;
  if (!expression.test(text)) {
    result = null;
  } else {
    const lines = text.split("\\n");
    const found = [];
    let more = false;
    for (let i = 0; i < lines.length; i++) {
      expression.lastIndex = 0;
      if (!expression.test(lines[i])) continue;
      if (found.length < maxLines) {
        found.push({ line: i + 1, raw: lines[i].slice(0, maxPreview + 1) });
      } else {
        more = true;
        break;
      }
    }
    result = { found, more };
  }
`);

function matcher(pattern, safeSliceStart) {
  const regex = /^\/(.*)\/([a-z]*)$/s.exec(pattern);
  if (!regex) {
    return (text) => {
      if (!text.includes(pattern)) return null;
      const lines = text.split("\n");
      const matchLines = [];
      let moreMatches = false;
      for (let i = 0; i < lines.length; i++) {
        if (!lines[i].includes(pattern)) continue;
        if (matchLines.length < MAX_HIT_LINES) {
          matchLines.push({ line: i + 1, preview: safeSliceStart(lines[i], MAX_PREVIEW_CHARS) });
        } else {
          moreMatches = true;
          break;
        }
      }
      return { matchLines, ...(moreMatches ? { moreMatches: true } : {}) };
    };
  }
  const context = createContext({
    expression: new RegExp(regex[1], regex[2]), text: "", maxLines: MAX_HIT_LINES, maxPreview: MAX_PREVIEW_CHARS, result: null,
  });
  return (text) => {
    context.text = text;
    context.result = null;
    regexMatchLines.runInContext(context, { timeout: 250 });
    const outcome = context.result;
    if (!outcome) return null;
    const matchLines = Array.from(outcome.found, ({ line, raw }) => ({ line, preview: safeSliceStart(raw, MAX_PREVIEW_CHARS) }));
    return { matchLines, ...(outcome.more ? { moreMatches: true } : {}) };
  };
}

function positiveInteger(value, fallback) {
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

// The composition layer binds the pure renderers to their path and byte-count
// context. Only the store enumerates files and runs user-supplied regexes.
export function createSearch({ records, readRecord }, renderers = {}) {
  const { archiveTarget, safeSliceStart, recordInfo, excerpt, foldIndex, renderArchive } = renderers;

  function* foldMetadata(sessionId) {
    for (const ref of records(sessionId)) {
      if (ref.version !== "v3") continue;
      try {
        yield readRecord(sessionId, ref, { metadataOnly: true });
      } catch { /* A damaged record cannot hide other entries. */ }
    }
  }

  function readTarget(args, sessionId, onRead) {
    const { toolCallId, query, offset, limit, charOffset } = args;
    const parsed = archiveTarget(toolCallId) ?? { key: toolCallId };
    if (!parsed || parsed.resultSeq !== undefined) return { error: "Invalid archive target" };
    const { key, first, last } = parsed;
    const start = first ? Number(first) : positiveInteger(offset, 1);
    const end = last ? Number(last) : first ? start : undefined;
    if (!Number.isSafeInteger(start) || start < 1 || (end !== undefined && (!Number.isSafeInteger(end) || end < start))) {
      return { error: "Invalid line range" };
    }
    const catalog = key.startsWith("fold:") && key.endsWith(":catalog");
    const base = catalog ? key.slice(0, -8) : key;
    const candidates = base.startsWith("cut:") ? [base.slice(4)] :
      /^(ingress|fold):/.test(base) ? [base] : ["ingress:" + base, base];
    let source;
    let record = key === "fold:index" ? foldIndex(foldMetadata(sessionId)) : undefined;
    let skipped = 0;
    for (const id of candidates) {
      if (record) break;
      for (const ref of records(sessionId)) {
        try {
          const found = readRecord(sessionId, ref,
            base.startsWith("cut:") ? { cutId: id } : { toolCallId: id });
          if (found) {
            record = renderArchive(found, catalog);
            // File reads and all tool aliases identify the same verified body.
            // Ingress uses the original trial key, even after settlement.
            if (!catalog) source = found.archiveKind === "ingress" ? found.targetId : ref.key + ".txt";
            break;
          }
        } catch (error) {
          if (error.toolCallId === id) return { error: `备份校验失败（${error.message}）。` };
          skipped++;
        }
      }
    }
    if (!record) return { error: "当前会话中没有该工具调用的可读备份。", skipped };
    if (query !== undefined) {
      if (typeof query !== "string" || !query || query.length > 512) return { error: "Invalid query" };
      const hits = [];
      const lines = record.text.split("\n");
      for (let i = start - 1; i < Math.min(end ?? lines.length, lines.length); i++) {
        const at = lines[i].indexOf(query);
        if (at < 0) continue;
        hits.push({ line: i + 1, text: lines[i].slice(Math.max(0, at - 60), at + 160) });
        if (hits.length >= Math.min(positiveInteger(limit, 20), MAX_MATCHES)) break;
      }
      onRead?.(record.toolCallId, hits.length && query.trim() ? source : undefined);
      return { ...recordInfo(record), hits };
    }
    const page = excerpt(record, start, end ? end - start + 1 : limit, charOffset);
    if (!page.error) onRead?.(record.toolCallId, page.text.trim() ? source : undefined);
    return page;
  }

  function recall(sessionId, args, options = {}) {
    if (!sessionId) return { error: "无可召回的持久化会话。" };
    const { toolCallId, pattern, limit, charOffset } = args ?? {};
    if (toolCallId !== undefined && (typeof toolCallId !== "string" || !toolCallId || pattern !== undefined)) {
      return { error: "请只指定 toolCallId 或 pattern 中的一项。" };
    }

    if (toolCallId !== undefined) return readTarget(args, sessionId, options.onRead);
    if (charOffset !== undefined) return { error: "charOffset 仅用于按 toolCallId 取回原文。" };
    let matches;
    if (typeof pattern !== "string" || !pattern.length || pattern.length > 200) return { error: "pattern 必须为 1–200 个字符。" };
    try {
      matches = matcher(pattern, safeSliceStart);
    } catch {
      return { error: "无效的正则表达式。" };
    }
    const hits = [];
    const seen = new Set();
    const maxMatches = Math.min(positiveInteger(limit, 20), MAX_MATCHES);
    const maxScanBytes = positiveInteger(options.maxScanBytes, RECALL_SCAN_MAX_BYTES);
    let skipped = 0;
    let scannedBytes = 0;
    let scanTruncated = false;
    for (const ref of records(sessionId)) {
      if (seen.has(ref.key)) continue;
      if (scannedBytes >= maxScanBytes) {
        scanTruncated = true;
        break;
      }
      let record;
      try {
        record = readRecord(sessionId, ref);
        if (record) record = renderArchive(record);
      } catch (error) {
        skipped++;
        continue;
      }
      if (!record) continue;
      seen.add(ref.key);
      scannedBytes += record.bytes;
      let found;
      try {
        found = matches(record.text);
      } catch {
        return { error: "正则匹配超时。", hits, skipped };
      }
      if (!found) continue;
      hits.push({ ...recordInfo(record), ...found });
      if (hits.length >= maxMatches) break;
    }
    return { hits, skipped, ...(scanTruncated ? { scanTruncated: true, scannedBytes } : {}) };
  }

  return { find: recall, recall };
}

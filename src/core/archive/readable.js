// Derived from Penro Loop v1.2.0 by Xiangjin Xie (muzhi-xie/penro-loop).
// Apache-2.0, see NOTICE and LICENSE-PENRO. Adapted to Pi messages and Shadow.
import { estimateTokens as tokens } from "../model/tokens.js";
import { temporaryOutputPath } from "../planner/cards.js";

const MAX_TEXT = 20000;
const lex = /"(?:\\[\s\S]|[^"\\])*"|[{}\[\],:]|[^\s{}\[\],:"]+/g;
function pretty(text) {
  if (!/^\s*[\[{]/.test(text)) return text;
  try {
    JSON.parse(text);
  } catch {
    return text;
  }
  const terms = Array.from(text.matchAll(lex));
  let depth = 0,
    previous = '',
    formatted = '',
    offset = 0;
  const gaps = [];
  for (const [index, term] of terms.entries()) {
    if (term.index > offset) gaps.push([index, text.slice(offset, term.index)]);
    offset = term.index + term[0].length;
    const token = term[0],
      closing = token === ']' || token === '}';
    if (closing) depth--;
    if (depth > 80 || formatted.length > 4_000_000) return text;
    const newline =
      (closing && !['{', '['].includes(previous)) || (!closing && ['{', '[', ','].includes(previous));
    formatted += (newline ? '\n' + '  '.repeat(depth) : previous === ':' ? ' ' : '') + token;
    if (token === '{' || token === '[') depth++;
    previous = token;
  }
  if (offset < text.length) gaps.push([terms.length, text.slice(offset)]);
  if (formatted === text) return text;
  return `@@json-layout ${JSON.stringify(gaps)}\n` + formatted;
}
function render(content) {
  if (Array.isArray(content))
    return content
      .map((block) => {
        if (block.type === 'text') return pretty(String(block.text ?? ''));
        if (block.type === 'tool_call' || block.type === 'toolCall') {
          const body =
            typeof block.arguments === 'string'
              ? pretty(block.arguments)
              : JSON.stringify(block.arguments, null, 2);
          return `tool: ${block.name}\n${body}`;
        }
        return JSON.stringify(block, null, 2);
      })
      .join('\n');
  return pretty(content);
}
export function readable(content, ctx) {
  return render(content)
    .split('\n')
    .map((line) => {
      if (
        ctx.byteLength(line) < 3000 &&
        tokens(line + '\n') <= 2048 &&
        !/^@@ (?:r|x)\d+ revision=/.test(line) &&
        !line.startsWith('@@continued ')
      )
        return line;
      const parts = [];
      let part = '';
      for (const char of line) {
        part += char;
        if (ctx.byteLength(part) >= 1000) {
          parts.push(part);
          part = '';
        }
      }
      if (part) parts.push(part);
      for (let i = 0; i < parts.length; i++) {
        if (tokens(JSON.stringify(parts[i]) + '\n') <= 2048) continue;
        const chars = Array.from(parts[i]);
        if (chars.length === 1) throw Error('Token estimator exceeds archive line budget');
        const mid = Math.floor(chars.length / 2);
        parts.splice(i, 1, chars.slice(0, mid).join(''), chars.slice(mid).join(''));
        i--;
      }
      return `@@continued ${parts.length}\n` + parts.map((value) => JSON.stringify(value)).join('\n');
    })
    .join('\n');
}
export function recoverBody(view) {
  const input = view.split('\n'),
    lines = [];
  for (let index = 0; index < input.length; index++) {
    const marker = /^@@continued (\d+)$/.exec(input[index]);
    if (!marker) {
      lines.push(input[index]);
      continue;
    }
    const count = Number(marker[1]);
    lines.push(
      input
        .slice(index + 1, index + 1 + count)
        .map((part) => JSON.parse(part))
        .join(''),
    );
    index += count;
  }
  const marker = lines[0]?.match(/^@@json-layout (\[.*\])$/);
  if (!marker) return lines.join('\n');
  const gaps = new Map(JSON.parse(marker[1]));
  const terms = lines.slice(1).join('\n').match(lex) ?? [];
  return terms.map((term, index) => (gaps.get(index) ?? '') + term).join('') + (gaps.get(terms.length) ?? '');
}

function positiveInteger(value, fallback) {
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

export function recordInfo(record, ctx) {
  const fullOutputPath = temporaryOutputPath(record.fullOutputPath, ctx);
  return {
    toolCallId: record.toolCallId,
    toolName: record.toolName,
    lines: record.lines,
    bytes: record.bytes,
    ...(fullOutputPath ? { fullOutputPath } : {}),
  };
}

export function excerpt(record, offset, limit, charOffset = 1, ctx) {
  const lines = record.text.split("\n");
  const start = positiveInteger(offset, 1) - 1;
  const end = Math.min(start + positiveInteger(limit, lines.length), lines.length);
  const selected = lines.slice(start, end).join("\n");
  const from = charOffset - 1;
  if (!Number.isSafeInteger(charOffset) || from < 0 || from > selected.length
    || (from > 0 && /[\uDC00-\uDFFF]/.test(selected.charAt(from)) && /[\uD800-\uDBFF]/.test(selected.charAt(from - 1)))) {
    return { error: "字符位置无效，请使用上次返回的 nextCharOffset。" };
  }
  let text = selected.slice(from, from + MAX_TEXT);
  if (from + text.length < selected.length && /[\uD800-\uDBFF]$/.test(text)) text = text.slice(0, -1);
  return {
    ...recordInfo(record, ctx), text, offset: start + 1, linesReturned: start < end ? text.split("\n").length : 0,
    truncated: from > 0 || from + text.length < selected.length || start > 0 || end < lines.length,
    ...(from + text.length < selected.length ? { nextCharOffset: from + text.length + 1 } : {}),
  };
}

// The store supplies readable v3 metadata, skipping damaged records.
export function foldIndex(metadata, ctx) {
  const rows = [];
  for (const meta of metadata) {
    if (meta?.archiveKind === "fold" && /^fold:[a-f0-9-]+$/.test(meta.targetId)) {
      rows.push(`${meta.ts} ${meta.targetId}:catalog (${meta.bytes} bytes)`);
    }
  }
  const text = rows.sort().reverse().join("\n");
  return { toolCallId: "fold:index", text, lines: rows.length, bytes: ctx.byteLength(text) };
}

export function renderArchive(record, catalog, directory, ctx) {
  if (record.archiveKind !== "fold") return record;
  const pages = directory(JSON.parse(record.text), record.targetId, record.transcriptVersion === 2, ctx);
  const text = catalog ? pages.catalog : pages.transcript;
  return { ...record, text, lines: text.split("\n").length };
}

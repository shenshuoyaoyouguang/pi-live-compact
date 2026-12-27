import { CARD_HEADER } from "../model/messages.js";
import { estimateTokens, safeSliceEnd, safeSliceStart } from "../model/tokens.js";

const ERROR_LINE = /error|fail|exception|assert|panic/i;
const FAILURE_LINE = /error|fail|exception|assert|panic|fatal|traceback|\[stderr\]|exit[ _]?code/i;
const FAILED_CARD_MAX = 6000;
const MIN_SAVED_TOKENS = 200;

export function temporaryOutputPath(path, ctx) {
  if (typeof path !== "string" || !ctx.paths.isAbsolute(path) || /[\r\n\0]/.test(path)) return undefined;
  const absolute = ctx.paths.resolve(path);
  const child = ctx.paths.relative(ctx.paths.tmpDir, absolute);
  if (child && child !== ".." && !child.startsWith(`..${ctx.paths.sep}`) && !ctx.paths.isAbsolute(child)) return absolute;
}

export function isToolFailure(text, isError = false) {
  if (isError) return true;
  const raw = text.trim();
  if (raw.startsWith("[stderr]")) return true;
  const exit = /\[exit code:\s*(-?\d+)\s*\]$/i.exec(raw)
    ?? /\[Command finished with exit code\s+(-?\d+)\s*\]$/i.exec(raw)
    ?? /^exit_code=\s*(-?\d+)$/i.exec(raw);
  if (exit) return Number(exit[1]) !== 0;
  if (raw.startsWith("{") && raw.endsWith("}")) {
    try {
      const value = JSON.parse(raw)?.exitCode;
      return typeof value === "number" && value !== 0;
    } catch {
      // Ordinary output may contain braces.
    }
  }
  return false;
}

export function cardText({
  toolName, toolCallId, text, pointer, callArguments, fullOutputPath, isError, backupPath, recallEnabled = false,
}, ctx) {
  const head = CARD_HEADER;
  const name = toolName || "tool";
  const id = toolCallId || "unknown";
  const body = String(text || "");
  const lines = body.split("\n");
  let args = "";
  if (callArguments !== undefined) {
    try {
      args = safeSliceStart(JSON.stringify(callArguments), 240);
    } catch {
      args = "[参数不可序列化]";
    }
  }
  const marked = name === "read" && !isError ? [] : lines.filter((line) => (isError ? FAILURE_LINE : ERROR_LINE).test(line));
  if (isError && marked.length > 40) return null;
  const first = lines.slice(0, 6).join("\n");
  const errors = marked.slice(0, isError ? 40 : 6).join("\n");
  const tail = lines.slice(isError ? -20 : -8).join("\n");
  let recovery = backupPath
    ? recallEnabled
      ? `原文已备份。可用 live_compact_recall 传入 toolCallId ${JSON.stringify(id)}（支持 offset/limit）按行取回。`
      : `原文备份：${JSON.stringify(backupPath)}。可用内置 read 的 offset/limit 按行读取。`
    : "原文未备份、不可取回。重新运行同一工具前先确认其副作用。";
  if (name === "read") recovery += "如需重读当前文件，文件此后可能已被修改。";
  const ingress = `[shadow:ingress:${id}]`;
  if (body.includes(ingress)) recovery += "\n" + ingress;
  const fullPath = temporaryOutputPath(fullOutputPath, ctx);
  if (fullPath) recovery += `\n工具另存的完整输出路径：${JSON.stringify(fullPath)}。`;
  const pointerNote = pointer ? "只留指针" : "已收起";
  return `${head}\n工具 ${name} 的长结果${pointerNote}。编号 ${id}。原文 ${lines.length} 行、${body.length} 字符。${recovery}${args ? `\n参数：${args}` : ""}\n开头：\n${isError ? first : safeSliceStart(first, 320)}\n含错误字样的行：\n${(isError ? errors : safeSliceStart(errors, 420)) || "无"}\n末尾摘录：\n${isError ? tail : safeSliceEnd(tail, 400)}`;
}

export function renderCut(cut, backupPath, { recallEnabled = false } = {}, ctx) {
  const card = cardText({ ...cut, backupPath, recallEnabled }, ctx);
  if (card === null || (cut.isError && card.length > FAILED_CARD_MAX)) return null;
  const cardTokens = estimateTokens(card);
  if (cut.tokens - cardTokens < MIN_SAVED_TOKENS) return null;
  return {
    ...cut,
    cardText: card,
    cardTokens,
    replacementContent: [...cut.images, { type: "text", text: card }],
  };
}

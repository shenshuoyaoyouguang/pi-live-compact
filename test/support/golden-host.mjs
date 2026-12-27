import assert from "node:assert/strict";
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync,
} from "node:fs";
import { join, resolve, sep, win32 } from "node:path";
import { tmpdir } from "node:os";
import piLiveCompact from "../../src/extension.js";

const ENV_PREFIXES = ["PI_LIVE_COMPACT_", "PENRO_PRESET", "BILLION_CONTEXT_", "BILI_NATIVE_PI"];

function isScopedEnv(key) {
  return ENV_PREFIXES.some(prefix => key.startsWith(prefix));
}

function flattenMessages(entries) {
  return entries.flatMap(entry => Array.isArray(entry.messages) ? entry.messages : [entry.message])
    .filter(Boolean);
}

function hydrate(value, projection, parentSessionFile) {
  if (Array.isArray(value)) return value.map(item => hydrate(item, projection, parentSessionFile));
  if (!value || typeof value !== "object") return value;
  if (value.$projectionEntries === true) return projection.entries;
  if (value.$projectionMessages === true) return flattenMessages(projection.entries);
  if (typeof value.$entryMessage === "string") {
    const entry = projection.entries.find(item => (item.sourceEntry?.id || item.sourceId) === value.$entryMessage);
    return entry?.messages?.[0] ?? entry?.message;
  }
  if (Array.isArray(value.$entryMessages)) {
    return value.$entryMessages.map(id => {
      const entry = projection.entries.find(item => (item.sourceEntry?.id || item.sourceId) === id);
      return entry?.messages?.[0] ?? entry?.message;
    }).filter(Boolean);
  }
  if (value.$parentSessionFile === true) return parentSessionFile;
  return Object.fromEntries(Object.entries(value).map(([key, item]) =>
    [key, hydrate(item, projection, parentSessionFile)]));
}

function applyEdits(entries, result) {
  for (const edit of result?.entries ?? []) {
    if (edit?.type !== "context_edit") continue;
    const entry = entries.find(item => (item.sourceEntry?.id || item.sourceId) === edit.targetId);
    assert.ok(entry, `context_edit target ${edit.targetId} exists in the recorded projection`);
    entry.messages = edit.replacement
      ? [{ ...entry.messages[0], content: edit.replacement.content }]
      : [];
  }
}

// The original Windows recording priced a 62-character JSON-escaped root
// and four escaped separators in the suffix \shadow\v3\<session>\<key>.txt.
// Match that input width before the extension renders and prices the cards.
function replayRoot() {
  const width = 62 + (sep === "/" ? 4 : 0);
  const fallback = sep === "/" ? "/tmp" : process.env.SystemRoot && join(process.env.SystemRoot, "Temp");
  for (const parent of [resolve(tmpdir()), fallback].filter(Boolean)) {
    const sample = join(parent, "XXXXXX"); // mkdtemp adds six ASCII characters
    const padding = width - (JSON.stringify(sample).length - 2);
    if (padding < 1 || /[^\x20-\x7e]/.test(sample)) continue;
    const prefix = "pi-lc-golden-".padEnd(padding, "-").slice(0, padding);
    return mkdtempSync(join(parent, prefix));
  }
  throw new Error("Golden replay requires a short ASCII temporary directory");
}

function normalize(value, root) {
  if (value === undefined) return null;
  const rootSlash = root.replaceAll("\\", "/");
  const rootEscaped = root.replaceAll("\\", "\\\\");
  const serialized = JSON.stringify(value, (key, item) => {
    if (key === "timestamp" && (typeof item === "number" || typeof item === "string")) return "<timestamp>";
    if (key === "elapsedMs" && typeof item === "number") return "<elapsedMs>";
    if (typeof item !== "string") return item;
    // Verify the native path and its exact JSON escaping before translating
    // only the temporary backup path to the recorded separator convention.
    if (key === "text") item = item.replace(/原文备份：("(?:[^"\\]|\\.)*")/, (_, encoded) => {
      const [session, file] = JSON.parse(encoded).split(sep).slice(-2);
      assert.equal(encoded, JSON.stringify(join(root, "shadow", "v3", session, file)));
      return "原文备份：" + JSON.stringify(win32.join("<temp>", "shadow", "v3", session, file));
    });
    return item.replaceAll(root, "<temp>").replaceAll(rootSlash, "<temp>").replaceAll(rootEscaped, "<temp>")
      .replace(/fold:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/gi, "fold:<uuid>");
  });
  return serialized === undefined ? null : JSON.parse(serialized);
}

function appendToolCall(entries, step) {
  const message = {
    role: "assistant",
    content: [{ type: "toolCall", id: step.callId, name: step.toolName, arguments: step.args }],
    stopReason: "toolUse",
  };
  entries.push({ sourceEntry: { id: step.sourceId }, messages: [message] });
}

function appendToolResult(entries, step, result) {
  const message = {
    role: "toolResult", toolCallId: step.callId, toolName: step.toolName,
    content: result?.content ?? [], isError: false,
  };
  entries.push({ sourceEntry: { id: step.sourceId }, messages: [message] });
}

export async function replayTranscript(directory) {
  const host = JSON.parse(readFileSync(join(directory, "host.json"), "utf8"));
  const projection = JSON.parse(readFileSync(join(directory, "projection.json"), "utf8"));
  const events = readFileSync(join(directory, "events.jsonl"), "utf8").trim().split(/\r?\n/)
    .filter(Boolean).map(line => JSON.parse(line));
  const root = replayRoot();
  const originalEnv = new Map(Object.entries(process.env).filter(([key]) => isScopedEnv(key)));
  const handlers = new Map();
  const tools = new Map();
  const commands = new Map();
  const session = host.session ?? {};
  const parentSessionFile = session.parentId ? join(root, "parent-session.jsonl") : undefined;
  if (parentSessionFile) {
    writeFileSync(parentSessionFile, JSON.stringify({ type: "session", id: session.parentId }) + "\n");
  }

  try {
    for (const key of Object.keys(process.env)) if (isScopedEnv(key)) delete process.env[key];
    Object.assign(process.env, host.env ?? {});
    process.env.PI_LIVE_COMPACT_SHADOW = join(root, "shadow");
    process.env.PI_LIVE_COMPACT_LOG = join(root, "events.jsonl");

    const api = {
      on(name, handler) {
        const registered = handlers.get(name) ?? [];
        registered.push(handler);
        handlers.set(name, registered);
      },
      registerTool(tool) { tools.set(tool.name, tool); },
      registerCommand(name, command) { commands.set(name, command); },
      getAllTools: () => host.peers?.tools ?? [],
      getCommands: () => host.peers?.commands ?? [],
    };
    piLiveCompact(api);

    const sessionManager = {
      getSessionId: () => session.id,
      buildSessionProjection: () => ({
        entries: projection.entries,
        messages: projection.messages ?? flattenMessages(projection.entries),
      }),
    };
    if (session.probe === "isPersisted") {
      sessionManager.isPersisted = () => session.persisted !== false;
    } else if (session.probe === "getSessionFile") {
      sessionManager.getSessionFile = () => join(root, `${session.id}.jsonl`);
    }
    if (session.parentId) {
      sessionManager.getHeader = () => ({ id: session.id, parentSession: parentSessionFile });
    }

    const ctx = {
      cwd: root,
      model: host.model,
      settings: host.settings,
      getContextUsage: () => host.usage,
      sessionManager,
    };
    let lastResult;
    const actual = [];
    for (const step of events) {
      if (step.op === "host_append_tool_call") {
        appendToolCall(projection.entries, step);
        continue;
      }
      if (step.op === "host_append_tool_result") {
        appendToolResult(projection.entries, step, lastResult);
        continue;
      }
      if (step.op === "host_apply_context_edits") {
        applyEdits(projection.entries, lastResult);
        continue;
      }

      let output;
      if (step.op === "callback") {
        const handler = handlers.get(step.name)?.at(-1);
        assert.equal(typeof handler, "function", `handler ${step.name} is registered`);
        output = await handler(hydrate(step.event ?? {}, projection, parentSessionFile), ctx);
      } else if (step.op === "tool_execute") {
        const tool = tools.get(step.name);
        assert.ok(tool, `tool ${step.name} is registered`);
        output = await tool.execute(step.callId, hydrate(step.args ?? {}, projection, parentSessionFile), undefined, undefined, ctx);
      } else {
        assert.fail(`unknown transcript operation: ${step.op}`);
      }
      lastResult = output;
      actual.push(normalize(output, root));
    }
    const traceFile = join(root, "events.jsonl");
    const trace = existsSync(traceFile)
      ? readFileSync(traceFile, "utf8").trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line))
      : [];
    return { returns: actual, trace: normalize(trace, root) };
  } finally {
    for (const key of Object.keys(process.env)) if (isScopedEnv(key)) delete process.env[key];
    for (const [key, value] of originalEnv) process.env[key] = value;
    rmSync(root, { recursive: true, force: true });
  }
}

export function readExpected(directory) {
  return JSON.parse(readFileSync(join(directory, "returns.json"), "utf8"));
}

export async function recordExpected(directory, { overwrite = false } = {}) {
  const output = await replayTranscript(directory);
  const file = join(directory, "returns.json");
  if (!overwrite && existsSync(file)) throw new Error(`拒绝覆盖既有 golden：${file}`);
  mkdirSync(directory, { recursive: true });
  writeFileSync(file, JSON.stringify(output, null, 2) + "\n");
  return output;
}

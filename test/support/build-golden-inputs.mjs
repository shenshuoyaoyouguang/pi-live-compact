import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(dirname(fileURLToPath(import.meta.url))), "fixtures", "golden");
const names = [
  "l1-archive", "l2-small-cut", "l2-cache-rewrite", "l3-invite-fold-confirm",
  "native-compaction-let-through", "owner-handoff", "append-only-protection", "fork",
  "persist-probe-missing", "unsupported-permanent",
];
const overwrite = process.argv.includes("--overwrite");

function entry(id, message) {
  return { sourceEntry: { id }, messages: [message] };
}

function user(id, content = id) {
  return entry(id, { role: "user", content });
}

function round(id, body) {
  return [
    entry(id, {
      role: "assistant", stopReason: "toolUse",
      content: [{ type: "toolCall", id, name: "bash", arguments: { command: id } }],
    }),
    entry(`res${id}`, {
      role: "toolResult", toolCallId: id, toolName: "bash",
      content: [{ type: "text", text: body }], isError: false,
    }),
  ];
}

function l2Projection(body = "x".repeat(8000)) {
  return {
    entries: [
      user("old"), ...["old-1", "old-2", "old-3", "old-4"].flatMap(id => round(id, body)),
      user("current"), ...round("current-1", "short"),
    ],
  };
}

function boundary(overrides = {}) {
  return {
    outcome: "completed", turnIndex: 1, messageEntryId: "current-1",
    message: { $entryMessage: "current-1" }, entries: [],
    toolResultEntryIds: ["rescurrent-1"],
    toolResults: { $entryMessages: ["rescurrent-1"] },
    context: { contextEntries: { $projectionEntries: true } }, ...overrides,
  };
}

function host(name, overrides = {}) {
  return {
    piVersion: "1.11.0",
    model: { id: "glm-5.3-flash", provider: "openai", api: "openai-completions", contextWindow: 200000 },
    usage: { tokens: 75000, contextWindow: 200000 },
    session: { id: `golden-${name}`, probe: "isPersisted", persisted: true },
    env: { PI_LIVE_COMPACT_START: "20000", PI_LIVE_COMPACT_GUARD_USER_SPANS: "0" },
    ...overrides,
  };
}

const start = { op: "callback", name: "session_start", event: { reason: "new" } };
const l1Event = {
  op: "callback", name: "tool_result", event: {
    type: "tool_result", toolName: "read", toolCallId: "fixture-read", input: { path: "src/example.js" },
    content: [{ type: "text", text: "z".repeat(48004) }], details: { exitCode: 0 }, isError: false,
  },
};
const turnFor = (overrides = {}) => ({ op: "callback", name: "turn_end", event: boundary(overrides) });

const scenes = {
  "l1-archive": {
    host: host("l1-archive"), projection: { entries: [] }, events: [start, l1Event],
  },
  "l2-small-cut": {
    host: host("l2-small-cut", {
      env: { PI_LIVE_COMPACT_START: "20000", PI_LIVE_COMPACT_GUARD_USER_SPANS: "0", PI_LIVE_COMPACT_MAX_REWRITE_RATIO: "0" },
    }),
    projection: l2Projection(),
    events: [start, turnFor()],
  },
  "l2-cache-rewrite": {
    host: host("l2-cache-rewrite", {
      env: { PI_LIVE_COMPACT_START: "20000", PI_LIVE_COMPACT_GUARD_USER_SPANS: "0", PI_LIVE_COMPACT_MAX_REWRITE_RATIO: "0.01" },
    }),
    projection: l2Projection("x".repeat(8000)), events: [start, turnFor()],
  },
  "l3-invite-fold-confirm": {
    host: host("l3-invite-fold-confirm", {
      usage: { tokens: 198000, contextWindow: 200000 },
      env: {
        PI_LIVE_COMPACT_START: "20000", PI_LIVE_COMPACT_GUARD_USER_SPANS: "0",
        PI_LIVE_COMPACT_LOCAL_CUT: "0",
      },
    }),
    projection: { entries: [
      user("old"), ...round("item0", "numbered line\n".repeat(6000)), user("current"),
    ] },
    events: [
      start,
      { op: "callback", name: "context", event: { messages: { $projectionMessages: true } } },
      {
        op: "host_append_tool_call", sourceId: "tool", callId: "tool", toolName: "live_compact_context",
        args: { action: "fold", changes: [{ start_id: "ritem0", text: "Completed prior work." }] },
      },
      {
        op: "tool_execute", name: "live_compact_context", callId: "tool",
        args: { action: "fold", changes: [{ start_id: "ritem0", text: "Completed prior work." }] },
      },
      { op: "host_append_tool_result", sourceId: "restool", callId: "tool", toolName: "live_compact_context" },
      {
        op: "callback", name: "turn_end", event: {
          outcome: "completed", turnIndex: 1, messageEntryId: "tool", message: { $entryMessage: "tool" },
          entries: [], toolResultEntryIds: ["restool"], toolResults: { $entryMessages: ["restool"] },
          context: { contextEntries: { $projectionEntries: true } },
        },
      },
      { op: "host_apply_context_edits" },
      {
        op: "callback", name: "turn_end", event: {
          outcome: "completed", turnIndex: 2, messageEntryId: "confirm",
          message: { role: "assistant", content: [], stopReason: "toolUse" }, entries: [],
          toolResultEntryIds: [], toolResults: [], context: { contextEntries: { $projectionEntries: true } },
        },
      },
    ],
  },
  "native-compaction-let-through": {
    host: host("native-compaction-let-through"),
    projection: { entries: [
      user("native-user"), entry("native-assistant", {
        role: "assistant", content: [{ type: "text", text: "A completed answer." }], stopReason: "stop",
      }),
    ] },
    events: [
      start,
      {
        op: "callback", name: "session_before_compact", event: {
          reason: "threshold", branchEntries: [
            { message: { role: "user", content: "native-user" } },
            { message: { role: "assistant", content: [{ type: "text", text: "A completed answer." }], stopReason: "stop" } },
          ],
        },
      },
      { op: "callback", name: "session_compact", event: { reason: "threshold", willRetry: false } },
      {
        op: "callback", name: "turn_end", event: turnFor({
          messageEntryId: "native-assistant", message: { $entryMessage: "native-assistant" },
          toolResultEntryIds: [], toolResults: [],
        }).event,
      },
    ],
  },
  "owner-handoff": {
    host: host("owner-handoff", {
      env: { PI_LIVE_COMPACT_START: "20000", PI_LIVE_COMPACT_GUARD_USER_SPANS: "0", PI_LIVE_COMPACT_OWNER: "billion" },
    }),
    projection: l2Projection(), events: [start, l1Event, turnFor()],
  },
  "append-only-protection": {
    host: host("append-only-protection", {
      model: { id: "claude-test", provider: "anthropic", api: "anthropic-messages", contextWindow: 200000 },
    }),
    projection: { entries: [
      user("old"),
      entry("old-1", {
        role: "assistant", stopReason: "toolUse",
        content: [{ type: "toolCall", id: "old-1", name: "bash", arguments: {}, thoughtSignature: "opaque-fixture" }],
      }),
      ...round("current-1", "short"),
    ] },
    events: [
      start,
      { op: "callback", name: "context", event: { messages: { $projectionMessages: true } } },
      {
        op: "callback", name: "turn_end", event: {
          outcome: "completed", turnIndex: 1, messageEntryId: "current-1",
          message: { $entryMessage: "current-1" }, entries: [], toolResultEntryIds: ["rescurrent-1"],
          toolResults: { $entryMessages: ["rescurrent-1"] },
          context: { contextEntries: { $projectionEntries: true } },
        },
      },
    ],
  },
  "fork": {
    host: host("fork", { session: { id: "golden-child", probe: "isPersisted", persisted: true, parentId: "golden-parent" } }),
    projection: { entries: [] },
    events: [
      { op: "callback", name: "session_start", event: { reason: "fork", previousSessionFile: { $parentSessionFile: true } } },
      l1Event,
    ],
  },
  "persist-probe-missing": {
    host: host("persist-probe-missing", { session: { id: "golden-persist-probe-missing", probe: "missing" } }),
    projection: { entries: [] }, events: [start, l1Event],
  },
  "unsupported-permanent": {
    host: host("unsupported-permanent"), projection: l2Projection(),
    events: [
      start,
      { op: "callback", name: "turn_end", event: { outcome: "completed", entries: [] } },
      turnFor(),
      turnFor(),
    ],
  },
};

for (const name of names) {
  const directory = join(root, name);
  mkdirSync(directory, { recursive: true });
  for (const file of ["host.json", "projection.json", "events.jsonl"]) {
    if (!overwrite && existsSync(join(directory, file))) throw new Error(`拒绝覆盖既有夹具：${join(directory, file)}`);
  }
  const scene = scenes[name];
  writeFileSync(join(directory, "host.json"), JSON.stringify(scene.host, null, 2) + "\n");
  writeFileSync(join(directory, "projection.json"), JSON.stringify(scene.projection, null, 2) + "\n");
  writeFileSync(join(directory, "events.jsonl"), scene.events.map(event => JSON.stringify(event)).join("\n") + "\n");
}

process.stdout.write(`生成 ${names.length} 组 golden 输入夹具\n`);

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { isBuiltin } from "node:module";
import { join, relative, sep } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../src/", import.meta.url));
const appIO = new Set(["app/compose.js", "app/config.js", "app/runtime.js"]);
const appEnv = new Set(["app/config.js", "app/runtime.js"]);

function allowed(file, specifier) {
  const app = file.startsWith("app/");
  const adapter = file.startsWith("adapters/");
  if (specifier.startsWith("node:") && isBuiltin(specifier)) {
    if (app && /^node:fs(?:\/|$)/.test(specifier)) return appIO.has(file);
    if (app && specifier === "node:process") return appEnv.has(file);
    return app || adapter;
  }
  if (!/^\.\.?\//.test(specifier) || specifier.includes("\\")) return false;
  // Resolve as an ESM URL first, including dot segments and percent escapes.
  const url = new URL(specifier, pathToFileURL(join(root, file)));
  const target = relative(root, fileURLToPath(url)).split(sep).join("/");
  const core = target.startsWith("core/");
  if (file === "index.js") return target === "app/compose.js";
  if (file.startsWith("core/")) return core;
  if (app) return core || target.startsWith("app/") ||
    (file === "app/compose.js" && target.startsWith("adapters/"));
  if (file.startsWith("adapters/pi/")) return core || target.startsWith("adapters/pi/");
  // Store and trace may reference core types in JSDoc only.
  if (file.startsWith("adapters/store/")) return /^adapters\/(store|trace)\//.test(target);
  return false;
}

// Keep quoted specifiers intact. Skip comments, regex bodies and template
// text, but inspect the expressions inside template interpolations.
function tokens(source) {
  const result = [];
  const token = /\s+|\/\/[^\r\n]*|\/\*.*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[\w$]+|\?\.|=>|./sy;
  const pattern = /\/(?:\\.|\[(?:\\.|[^\]\\])*\]|[^/\\[\r\n])+\/[a-z]*/y;
  const template = /(?:\\.|[^`\\$]|\$(?!\{))*(`|\$\{)/sy;
  let pos = 0;
  function scan() {
    let depth = 0;
    while (pos < source.length) {
      token.lastIndex = pos;
      const [part] = token.exec(source);
      pos = token.lastIndex;
      if (/^\s|^\/[/*]/.test(part)) continue;
      if (part === "}" && depth-- === 0) return;
      if (part === "{") depth++;
      if (part === "`") {
        for (;;) {
          template.lastIndex = pos;
          const [, end] = template.exec(source);
          pos = template.lastIndex;
          if (end === "`") break;
          result.push("(");
          scan();
          result.push(")");
        }
      }
      if (part === "/" && /^(?:[=(:,!;&|?{\[]|=>|return)$/.test(result.at(-1))) {
        pattern.lastIndex = pos - 1;
        if (pattern.test(source)) pos = pattern.lastIndex;
      }
      result.push(part);
    }
  }
  scan();
  return result;
}

function violations(file, source) {
  const parts = tokens(source);
  if (file.startsWith("core/ports/")) return parts.length ? ["ports must contain only typedef comments"] : [];
  const core = file.startsWith("core/");
  const errors = [];
  for (const [i, word] of parts.entries()) {
    const next = parts[i + 1];
    const bracket = next === "?." ? i + 2 : i + 1;
    const field = parts[bracket] === "[" && /^['"]/.test(parts[bracket + 1])
      ? parts[bracket + 1].slice(1, -1)
      : next === "." || next === "?." ? parts[i + 2] : undefined;
    const member = parts[i - 1] === "." || parts[i - 1] === "?.";
    if (core) {
      if (word === "process" || word === "require" || field === "process" ||
          (word === "Date" && field === "now") || (word === "Math" && field === "random") ||
          (!member && /^(randomUUID|createHash|tmpdir|realpathSync|basename)$/.test(word) && next === "(")) {
        errors.push(field ? word + "." + field : word);
      }
    }
    if (file.startsWith("app/") && !appEnv.has(file) &&
        ((word === "process" && field === "env") || (word === "globalThis" && field === "process"))) {
      errors.push("process.env");
    }
    if (member || !["import", "from", "require"].includes(word)) continue;
    const call = next === "(" && word !== "from";
    const value = call ? parts[i + 2] : next;
    const literal = /^['"]/.test(value);
    if (call && (core || !literal || ![")", ","].includes(parts[i + 3]))) {
      errors.push(word + "()");
    } else if (literal && !allowed(file, value.slice(1, -1))) {
      errors.push(value);
    }
  }
  return errors;
}

test("layer dependencies and deterministic core", () => {
  const failures = [];
  const files = readdirSync(root, { recursive: true }).map(name => name.split(sep).join("/"));
  for (const file of ["protocol.js", "ports/clock.js", "ports/host.js", "ports/ids.js", "ports/store.js", "ports/trace.js"]) {
    assert.ok(files.includes("core/" + file), "missing core/" + file);
  }
  for (const file of files) {
    if (!/^(?:(?:core|adapters|app)\/.*\.[cm]?js|index\.js)$/.test(file)) continue;
    const source = readFileSync(join(root, file), "utf8");
    for (const violation of violations(file, source)) failures.push(file + ": " + violation);
  }
  assert.deepEqual(failures, []);
});

test("boundary rules distinguish imports and executable code from comments and strings", () => {
  const core = "core/model/messages.js";
  for (const source of [
    'import "node:fs"', 'export * from "path"', 'import x from "../../plan.mjs"',
    'import "../model/../../app/config.js"', 'import /* dynamic */ ("../protocol.js")',
    'require("fs")', 'globalThis.process.env', 'process?.env', 'Math["random"]()', '`${Date.now()}`',
  ]) assert.ok(violations(core, source).length, source);
  assert.deepEqual(violations(core, String.raw`
    // import "node:fs"
    /** @typedef {import("../ports/ids.js").Ids} Ids */
    import { LIMITS } from "../protocol.js";
    const hint = "process.env Date.now() import('fs')";
    const re = /require\(.*\)/;
    ctx.paths.basename(path);
  `), []);
  assert.ok(violations("core/ports/host.js", "export {};").length);
  assert.ok(violations("app/engine.js", "process.env").length);
  assert.ok(violations(core, "Math?.['random']()").length);
  assert.ok(violations(core, "globalThis['process'].env").length);
  assert.ok(violations(core, 'export { x } from "../%2e%2e/extension.js"').length);
  assert.ok(allowed("app/runtime.js", "node:fs/promises"));
  assert.ok(!allowed("app/engine.js", "node:fs"));
  assert.ok(allowed("app/compose.js", "../adapters/pi/index.js"));
  assert.ok(!allowed("app/engine.js", "../adapters/pi/index.js"));
  assert.ok(!allowed("adapters/pi/index.js", "../store/v3.js"));
  assert.ok(allowed("adapters/store/v3.js", "../trace/jsonl.js"));
  assert.ok(!allowed("adapters/trace/jsonl.js", "../../app/config.js"));
  assert.ok(allowed("index.js", "./app/compose.js"));
  assert.ok(!allowed("index.js", "./extension.js"));
});

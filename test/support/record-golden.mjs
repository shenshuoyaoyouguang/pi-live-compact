import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { recordExpected } from "./golden-host.mjs";

if (process.argv[2] !== "--record") {
  throw new Error("需要显式传入 --record 才会写入 golden 预期值");
}

const overwrite = process.argv.includes("--overwrite");
const root = join(dirname(dirname(fileURLToPath(import.meta.url))), "fixtures", "golden");
const names = readdirSync(root, { withFileTypes: true }).filter(entry => entry.isDirectory())
  .map(entry => entry.name).sort();
for (const name of names) {
  await recordExpected(join(root, name), { overwrite });
  process.stdout.write(`recorded ${name}\n`);
}

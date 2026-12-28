// Runs every test file. Node 20 does not expand patterns for --test, and neither does the Windows shell.
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const files = readdirSync(new URL("../test", import.meta.url), { recursive: true })
  .map((f) => `test/${String(f).replaceAll("\\", "/")}`)
  .filter((f) => f.endsWith(".test.ts"))
  .sort();
if (!files.length) throw new Error("No test files found");
const run = spawnSync(process.execPath, ["--import", "tsx", "--test", ...files], { cwd: root, stdio: "inherit" });
process.exit(run.status ?? 1);

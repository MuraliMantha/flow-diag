// Runs at the end of every turn. Leaves at once unless this project turned the note on.
import { existsSync } from "node:fs";
import path from "node:path";

const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
if (existsSync(path.join(root, ".flow-diag", "local", "turn-note.json"))) {
  process.argv.splice(1, process.argv.length, "flow-diag", "turn-note", "--project", root);
  await import("../runtime/cli.js").catch(() => {});
}

import { promises as fs } from "node:fs";
import path from "node:path";
import { git } from "./git.js";

const BEGIN = "<!-- flow-diag:start -->";
const END = "<!-- flow-diag:end -->";

export const AGENT_TEXT = `${BEGIN}
## Project map (flow-diag)

This project has a map of its architecture, business journeys and code paths in \`.flow-diag/map.json\`.

- Before changing code you do not know, call the flow-diag \`explain\` tool with the topic, file or endpoint.
- Before you finish a change, call \`impact\`. Tell the user which journeys and rules are affected, and which changed files the map does not know.
- When a change alters how a journey works, update the map with \`/flow-diag:refresh\` (or the \`save_trace\`, \`save_process\` and \`mark_checked\` tools).
${END}`;

export interface FilePlan {
  file: string;
  before: string;
  after: string;
}

/** The instructions file with our section added or brought up to date. Nothing is written here. */
export async function planAgentText(root: string, name?: string): Promise<FilePlan> {
  const exists = (f: string) => fs.stat(path.join(root, f)).then(() => true, () => false);
  const pick = name ?? ((await exists("CLAUDE.md")) ? "CLAUDE.md" : (await exists("AGENTS.md")) ? "AGENTS.md" : "CLAUDE.md");
  if (!/^(CLAUDE|AGENTS)\.md$/.test(pick)) throw new Error("Only CLAUDE.md or AGENTS.md can be set up.");
  const file = path.join(root, pick);
  const before = await fs.readFile(file, "utf8").catch((e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT") return "";
    throw e;
  });
  const eol = before.includes("\r\n") ? "\r\n" : "\n";
  const block = AGENT_TEXT.replace(/\n/g, eol);
  const a = before.indexOf(BEGIN);
  const b = before.indexOf(END);
  if ((a === -1) !== (b === -1) || b < a) throw new Error(`${pick} has a broken flow-diag section. Remove the lines with "flow-diag:start" and "flow-diag:end", then try again.`);
  const after = a === -1 ? `${before.trimEnd()}${before.trim() ? eol + eol : ""}${block}${eol}` : before.slice(0, a) + block + before.slice(b + END.length);
  return { file, before, after };
}

const HOOK_MARK = "# flow-diag hook";
export const HOOK_TEXT = `#!/bin/sh
${HOOK_MARK}: after a commit, say which journeys it affects. Never blocks.
if command -v flow-diag >/dev/null 2>&1; then flow-diag impact --commit "$(git rev-parse HEAD)" --brief || true; fi
exit 0
`;

export async function planHook(root: string): Promise<FilePlan> {
  const dir = (await git(root, ["rev-parse", "--git-path", "hooks"]).catch(() => { throw new Error("This folder is not a git repository."); })).trim();
  const file = path.join(path.resolve(root, dir), "post-commit");
  const before = await fs.readFile(file, "utf8").catch(() => "");
  if (before && !before.includes(HOOK_MARK)) throw new Error(`${file} already has a hook of yours, so it is left alone. To use both, add this line to it:\n  flow-diag impact --commit "$(git rev-parse HEAD)" --brief || true`);
  return { file, before, after: HOOK_TEXT };
}

export async function writePlan(p: FilePlan, executable = false): Promise<void> {
  await fs.mkdir(path.dirname(p.file), { recursive: true });
  await fs.writeFile(p.file, p.after, "utf8");
  if (executable) await fs.chmod(p.file, 0o755);
}

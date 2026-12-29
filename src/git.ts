import { execFile, spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

/** Inside a git hook these point at the repository of the hook, whatever the folder. */
function cleanEnv(): NodeJS.ProcessEnv {
  const { GIT_DIR: _d, GIT_WORK_TREE: _w, GIT_INDEX_FILE: _i, GIT_PREFIX: _p, ...env } = process.env;
  return env;
}

const run = promisify(execFile);

/** Read-only git. Never runs helpers a repository could configure (fsmonitor, external diff, textconv). */
export async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await run("git", ["-c", "core.fsmonitor=false", "-c", "core.quotepath=off", ...args], { cwd, env: cleanEnv(), maxBuffer: 256 * 1024 * 1024, windowsHide: true });
  return stdout;
}

export const isRevision = (ref: string) => /^[A-Za-z0-9_./~^@{}-]+$/.test(ref) && !ref.startsWith("-");

export interface FileChange {
  /** Path now, relative to the project root, with forward slashes. */
  file: string;
  /** Path before, when it was renamed. */
  from?: string;
  status: "added" | "changed" | "deleted" | "renamed";
  /** Changed line blocks: first line and count, before and after. Missing when git gives none (binary, untracked). */
  hunks?: Hunk[];
}
export interface Hunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
}

const posix = (p: string) => p.replace(/\\/g, "/");

/**
 * The git repositories that hold these files. A project folder can be one
 * repository, part of one, or a folder with several repositories inside.
 * "." is the project root itself.
 */
export async function findRepos(root: string, files: Iterable<string>): Promise<string[]> {
  const dirs = new Set<string>(["."]);
  for (const f of files) {
    const parts = posix(f).split("/");
    if (parts.includes("..")) continue;
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join("/"));
  }
  const out: string[] = [];
  await Promise.all(
    [...dirs].map(async (d) => {
      if (d === ".") {
        if (await git(root, ["rev-parse", "--is-inside-work-tree"]).catch(() => null)) out.push(".");
      } else if (await fs.stat(path.join(root, d, ".git")).catch(() => null)) out.push(d);
    }),
  );
  return out.sort();
}

export const inRepo = (repo: string, file: string) => (repo === "." ? file : `${repo}/${file}`);

/** Deepest repository that holds a file. */
export function repoOf(repos: string[], file: string): string | undefined {
  return repos.filter((r) => r === "." || file.startsWith(`${r}/`)).sort((a, b) => (b === "." ? 0 : b.length) - (a === "." ? 0 : a.length))[0];
}

/** Many files as they were at a commit, with one git process. Paths are relative to `dir`. */
export function filesAt(dir: string, commit: string, paths: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!paths.length || !isRevision(commit)) return Promise.resolve(out);
  return new Promise((resolve) => {
    const child = spawn("git", ["cat-file", "--batch"], { cwd: dir, env: cleanEnv(), windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
    const parts: Buffer[] = [];
    child.stdout.on("data", (b: Buffer) => parts.push(b));
    child.on("error", () => resolve(out));
    child.stdin.on("error", () => {});
    child.on("close", () => {
      const all = Buffer.concat(parts);
      let at = 0;
      for (const p of asked) {
        const nl = all.indexOf(10, at);
        if (nl === -1) break;
        const head = all.toString("utf8", at, nl);
        at = nl + 1;
        const size = head.match(/^[0-9a-f]+ (\w+) (\d+)$/);
        if (!size) continue; // "... missing"
        const n = Number(size[2]);
        if (size[1] === "blob") out.set(p, all.toString("utf8", at, at + n));
        at += n + 1;
      }
      resolve(out);
    });
    const asked = paths.filter((p) => !/[\r\n]/.test(p));
    child.stdin.end(asked.map((p) => `${commit}:./${p}\n`).join(""));
  });
}

export const headOf = (dir: string) => git(dir, ["rev-parse", "HEAD"]).then((s) => s.trim());

/** The last commit made before a moment, on the current branch. */
export const commitBefore = (dir: string, iso: string) => git(dir, ["rev-list", "-1", `--before=${iso}`, "HEAD"]).then((s) => s.trim() || undefined);

/** Changes from a commit to the files on disk (or to another commit). */
export async function changesSince(root: string, repo: string, from: string, to?: string): Promise<FileChange[]> {
  if (!isRevision(from) || (to && !isRevision(to))) throw new Error(`Not a git revision: '${from}'`);
  const dir = path.join(root, repo);
  const range = to ? [from, to] : [from];
  const base = ["diff", "--relative", "--no-color", "--no-ext-diff", "--no-textconv", "--ignore-submodules", "-M70%"];
  const [names, patch, untracked] = await Promise.all([
    git(dir, [...base, "--name-status", "-z", ...range, "--"]),
    git(dir, [...base, "--unified=0", "--src-prefix=a/", "--dst-prefix=b/", ...range, "--"]),
    to ? "" : git(dir, ["ls-files", "--others", "--exclude-standard", "-z"]),
  ]);
  const hunks = parseHunks(patch);
  const out: FileChange[] = [];
  const f = names.split("\0");
  for (let i = 0; i < f.length - 1; ) {
    const code = f[i++]![0];
    if (code === "R" || code === "C") {
      const before = f[i++]!;
      const now = f[i++]!;
      out.push({ file: inRepo(repo, now), ...(code === "R" ? { from: inRepo(repo, before) } : {}), status: code === "R" ? "renamed" : "added", hunks: hunks.get(now) ?? [] });
    } else {
      const now = f[i++]!;
      const h = hunks.get(now);
      out.push({ file: inRepo(repo, now), status: code === "A" ? "added" : code === "D" ? "deleted" : "changed", ...(h ? { hunks: h } : {}) });
    }
  }
  // A nested repository shows up as an untracked folder ("name/"): it is looked at on its own.
  for (const u of untracked.split("\0")) if (u && !u.endsWith("/") && !posix(u).startsWith(".flow-diag/")) out.push({ file: inRepo(repo, u), status: "added" });
  return out.filter((c) => !/(^|\/)\.flow-diag\//.test(c.file));
}

/** Line blocks per file (by its new name) from a diff without context lines. */
export function parseHunks(patch: string): Map<string, Hunk[]> {
  const out = new Map<string, Hunk[]>();
  let old = "";
  let cur: Hunk[] | null = null;
  let skip = 0;
  for (const line of patch.split("\n")) {
    // Inside a block every line is content, even one that looks like a header.
    if (skip > 0 && /^[-+]/.test(line)) {
      skip--;
      continue;
    }
    if (line.startsWith("diff --git ")) cur = null;
    else if (line.startsWith("--- ")) old = line.slice(4).replace(/\t$/, "");
    else if (line.startsWith("+++ ")) {
      const now = line.slice(4).replace(/\t$/, "");
      const name = now === "/dev/null" ? old : now;
      cur = [];
      out.set(name.replace(/^[ab]\//, ""), cur);
    } else if (cur) {
      const m = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
      if (m) {
        const h = { oldStart: Number(m[1]), oldCount: Number(m[2] ?? 1), newStart: Number(m[3]), newCount: Number(m[4] ?? 1) };
        cur.push(h);
        skip = h.oldCount + h.newCount;
      }
    }
  }
  return out;
}

/** Where a line of the old file is now; null when that line itself was changed or removed. */
export function movedLine(hunks: Hunk[], line: number): number | null {
  let shift = 0;
  for (const h of hunks) {
    // With no old lines, git gives the line *after which* the new ones were added.
    if (h.oldCount === 0 ? h.oldStart >= line : h.oldStart > line) break;
    if (h.oldCount > 0 && line < h.oldStart + h.oldCount) return null;
    shift = h.newStart + h.newCount - (h.oldStart + h.oldCount);
    if (h.oldCount === 0) shift -= 1;
    if (h.newCount === 0) shift += 1;
  }
  return line + shift;
}

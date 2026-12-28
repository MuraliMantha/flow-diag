import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { changesSince, commitBefore, findRepos, git, headOf, isRevision, movedLine, repoOf, type FileChange } from "./git.js";
import { parseRef, symbolsIn } from "./refs.js";
import { impactOf, refFile, type Impact } from "./shared/impact.js";
import type { FlowMap } from "./shared/schema.js";

/** Everything in the map that points at code. */
export function citedFiles(map: FlowMap): Set<string> {
  const out = new Set<string>();
  const add = (r?: string) => r && out.add(refFile(r));
  map.containers.forEach((c) => c.paths?.forEach(add));
  map.modules.forEach((m) => (m.paths?.forEach(add), m.components?.forEach((c) => add(c.code))));
  map.inventory.forEach((e) => add(e.code));
  map.traces.forEach((t) => t.steps.forEach((s) => s.code?.forEach(add)));
  return out;
}

/** Folders in the map end the walk too: "server/products" may itself be a repository. */
const reposFor = (root: string, map: FlowMap) => findRepos(root, [...citedFiles(map)].map((f) => `${f}/x`));

const DEF = /^\s*(?:@\w|(?:export\s+|default\s+|public\s+|private\s+|protected\s+|static\s+|async\s+|abstract\s+|final\s+|override\s+)*(?:def|class|function|interface|type|enum|const|let|var|func|fn|impl|struct|trait|module)\b|(?:public|private|protected|internal|static)\s|(?:async\s+)?[A-Za-z_$][\w$]*\s*\([^;]*\)\s*(?::[^;]*)?\{\s*$)/;
const indentOf = (l: string) => l.match(/^\s*/)![0].replace(/\t/g, "    ").length;
const KEYWORD = /^\s*(?:if|for|while|switch|catch|else|return|with|do|try)\b/;
const isDef = (l: string) => DEF.test(l) && !KEYWORD.test(l);

/** The function or class around a line (1-based, inclusive). Top-level code gives a few lines around it. */
export function blockAt(lines: string[], line: number): [number, number] {
  let i = Math.min(Math.max(line, 1), lines.length) - 1;
  while (i < lines.length - 1 && !lines[i]!.trim()) i++;
  while (i < lines.length - 1 && /^\s*@/.test(lines[i]!)) i++;
  let s = i;
  if (!isDef(lines[i] ?? "")) {
    const at = indentOf(lines[i] ?? "");
    s = -1;
    for (let k = i - 1, limit = at; k >= 0 && limit > 0; k--) {
      const l = lines[k]!;
      if (!l.trim() || indentOf(l) >= limit) continue;
      limit = indentOf(l);
      if (isDef(l)) {
        s = k;
        break;
      }
    }
    if (s === -1) return [Math.max(1, i - 2), Math.min(lines.length, i + 4)];
  }
  const own = indentOf(lines[s]!);
  let e = s;
  for (let k = s + 1; k < lines.length; k++) {
    const l = lines[k]!;
    if (!l.trim()) continue;
    if (indentOf(l) <= own && !/^\s*[)}\]]/.test(l)) break;
    e = k;
  }
  while (s > 0 && /^\s*@/.test(lines[s - 1]!)) s--;
  return [s + 1, e + 1];
}

export interface Changes {
  /** False when the project (or the commit it was checked at) is not in git: nothing can be said. */
  tracked: boolean;
  why?: string;
  /** Moment the comparison starts from. */
  since?: string;
  files: FileChange[];
  impact: Impact;
}

/** What the first commit of a repository is compared with. */
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
const NOTHING: Impact = { known: [], unknown: [], journeys: [], traces: [] };

async function textAt(root: string, repos: string[], file: string, commit?: string): Promise<string[] | null> {
  try {
    if (!commit) return (await fs.readFile(path.join(root, file), "utf8")).split(/\r?\n/);
    const repo = repoOf(repos, file);
    if (!repo) return null;
    return (await git(path.join(root, repo), ["show", `${commit}:./${repo === "." ? file : file.slice(repo.length + 1)}`])).split(/\r?\n/);
  } catch {
    return null;
  }
}

/** A code path's cited files, as they are now. Same code, same mark. */
export async function traceMark(root: string, map: FlowMap, id: string, cache = new Map<string, Promise<string>>()): Promise<string> {
  const files = [...new Set(map.traces.find((t) => t.id === id)?.steps.flatMap((s) => (s.code ?? []).map(refFile)) ?? [])].sort();
  const read = (f: string) => {
    let p = cache.get(f);
    if (!p) cache.set(f, (p = fs.readFile(path.join(root, f), "utf8").then((t) => createHash("sha1").update(t.replace(/\r\n/g, "\n")).digest("hex"), () => "-")));
    return p;
  };
  const h = createHash("sha1");
  for (const f of files) h.update(`${f}\0${await read(f)}\0`);
  return h.digest("hex").slice(0, 16);
}

/** Work out what a set of file changes does to the map. */
export async function impactOfChanges(root: string, map: FlowMap, files: FileChange[], opts: { repos: string[]; to?: string; skip?: ReadonlySet<string>; fresh?: (trace: string) => boolean; reverted?: ReadonlySet<string> } = { repos: [] }): Promise<Impact> {
  const by = new Map<string, FileChange>();
  for (const c of files) {
    by.set(c.file, c);
    if (c.from) by.set(c.from, c);
  }
  const cited = citedFiles(map);
  const texts = new Map<string, string[] | null>();
  await Promise.all(
    files.filter((c) => c.status !== "deleted" && (cited.has(c.file) || (c.from && cited.has(c.from)))).map(async (c) => texts.set(c.file, await textAt(root, opts.repos, c.file, opts.to))),
  );
  const touched = (ref: string, trace: string, text: string): "lines" | "file" | null => {
    const c = by.get(refFile(ref));
    if (!c) return opts.reverted?.has(trace) ? "lines" : null;
    const { line, end } = parseRef(ref);
    const lines = texts.get(c.file);
    // Gone, new, or no line to compare: take it as changed.
    if (c.status === "deleted" || line === undefined || !c.hunks || !lines) return "lines";
    if (c.hunks.length === 0) return "file";
    const hits = (from: number, to: number) => c.hunks!.some((h) => (h.newCount === 0 ? h.newStart >= from && h.newStart < to : h.newStart <= to && h.newStart + h.newCount - 1 >= from));
    const span = (at: number): [number, number] => {
      const [a, b] = blockAt(lines, at);
      return end ? [Math.min(a, at), Math.max(at + end - (line ?? end), Math.min(b, at + end - line))] : [a, b];
    };
    // The line number may be from the old code or from today's. The code name in the step says which.
    const now = movedLine(c.hunks, line);
    const names = symbolsIn(text);
    const named = (at: number) => {
      const [a, b] = span(at);
      return names.some((s) => lines.slice(Math.max(0, a - 1), b).join("\n").includes(s));
    };
    if (opts.fresh?.(trace)) return hits(...span(line)) ? "lines" : "file";
    if (now === null) return "lines";
    if (now === line) return hits(...span(line)) ? "lines" : "file";
    const oldFits = named(now);
    const newFits = line <= lines.length && named(line);
    const spots = names.length === 0 ? [now] : oldFits === newFits ? [now, ...(line <= lines.length ? [line] : [])] : [oldFits ? now : line];
    return spots.some((at) => hits(...span(at))) ? "lines" : "file";
  };
  const list = files.map((c) => c.file);
  const known = impactOf(map, [...new Set([...list, ...files.flatMap((c) => (c.from ? [c.from] : []))])], touched, opts.skip);
  // A renamed file counts once, under its new name.
  const alias = new Map(files.flatMap((c) => (c.from ? [[c.from, c.file] as const] : [])));
  const seen = new Set(known.known.map((f) => alias.get(f) ?? f));
  return { ...known, known: list.filter((f) => seen.has(f)), unknown: list.filter((f) => !seen.has(f)) };
}

/** What changed in the code since the map was last checked against it. */
export async function changesSinceMap(root: string, map: FlowMap): Promise<Changes> {
  const repos = await reposFor(root, map);
  if (!repos.length) return { tracked: false, why: "This project is not in git, so changes cannot be followed.", files: [], impact: NOTHING };
  const checked = map.checked ?? (await baseline(root, repos, map.generatedAt));
  const files: FileChange[] = [];
  const lost: string[] = [];
  await Promise.all(
    repos.map(async (r) => {
      const from = checked.commits[r];
      if (!from) return;
      try {
        files.push(...(await changesSince(root, r, from)));
      } catch {
        // The commit is gone (rebased, or a shallow copy): fall back to the date.
        const near = await commitBefore(path.join(root, r), checked.at).catch(() => undefined);
        if (near) files.push(...(await changesSince(root, r, near).catch(() => [])));
        else lost.push(r);
      }
    }),
  );
  if (!repos.some((r) => checked.commits[r]) || lost.length === repos.length) {
    return { tracked: false, why: "The commit this map was made from is not in this copy of the repository.", files: [], impact: NOTHING };
  }
  files.sort((a, b) => a.file.localeCompare(b.file));
  // Code paths saved or confirmed since then, whose files have not changed again.
  const marks = map.checked?.traces ?? {};
  const cache = new Map<string, Promise<string>>();
  const skip = new Set<string>();
  await Promise.all(Object.entries(marks).map(async ([id, m]) => (await traceMark(root, map, id, cache)) === m && skip.add(id)));
  // Checked after a change that was then undone: the code equals the old commit, but not what was checked.
  const touchedFiles = new Set(files.flatMap((c) => [c.file, c.from]));
  const reverted = new Set(map.traces.filter((t) => t.id in marks && !skip.has(t.id) && !t.steps.some((s) => s.code?.some((r) => touchedFiles.has(refFile(r))))).map((t) => t.id));
  const impact = await impactOfChanges(root, map, files, { repos, skip, reverted, fresh: (t) => t in marks });
  return { tracked: true, since: checked.at, files, impact };
}

/** Changes picked by the user: uncommitted ones, since a revision, or in one commit. */
export async function changesFor(root: string, map: FlowMap, pick: { base?: string; commit?: string; files?: string[] } = {}): Promise<Changes> {
  if (pick.files?.length) {
    const files: FileChange[] = pick.files.map((f) => {
      const rel = path.relative(root, path.resolve(root, f)).replace(/\\/g, "/");
      if (rel.startsWith("..") || path.isAbsolute(rel)) throw new Error(`${f} is outside the project`);
      return { file: refFile(rel), status: "changed" };
    });
    return { tracked: true, files, impact: await impactOfChanges(root, map, files, { repos: [] }) };
  }
  const repos = await reposFor(root, map);
  if (!repos.length) throw new Error("This project is not in git. Name the changed files instead.");
  for (const r of [pick.base, pick.commit]) if (r && !isRevision(r)) throw new Error(`Not a git revision: '${r}'`);
  const files: FileChange[] = [];
  const failed: string[] = [];
  const to = pick.commit;
  for (const r of repos) {
    const dir = path.join(root, r);
    try {
      if (to) {
        const parent = await git(dir, ["rev-parse", "--verify", "--quiet", `${to}~1`]).then((s) => s.trim(), () => EMPTY_TREE);
        files.push(...(await changesSince(root, r, parent, to)));
      }
      else {
        const from = pick.base ? (await git(dir, ["merge-base", pick.base, "HEAD"])).trim() : "HEAD";
        files.push(...(await changesSince(root, r, from)));
      }
    } catch {
      failed.push(r);
    }
  }
  if (failed.length === repos.length) throw new Error(`Git does not know '${pick.commit ?? pick.base ?? "HEAD"}' in this project.`);
  files.sort((a, b) => a.file.localeCompare(b.file));
  return { tracked: true, files, impact: await impactOfChanges(root, map, files, { repos, ...(to ? { to } : {}) }) };
}

type Checked = NonNullable<FlowMap["checked"]>;

/** Where each repository stood at a moment (default: now). */
async function baseline(root: string, repos: string[], at?: string): Promise<Checked> {
  const commits: Record<string, string> = {};
  await Promise.all(
    repos.map(async (r) => {
      const c = await (at ? commitBefore(path.join(root, r), at) : headOf(path.join(root, r))).catch(() => undefined);
      if (c) commits[r] = c;
    }),
  );
  return { at: at ?? new Date().toISOString(), commits };
}

/** Record that these code paths match the code as it is now. Outside git nothing is recorded. */
export async function markChecked(root: string, map: FlowMap, traces: string[], generatedAt = map.generatedAt): Promise<FlowMap> {
  const repos = await reposFor(root, map);
  if (!repos.length) return map;
  const checked = map.checked ?? (await baseline(root, repos, generatedAt));
  // A repository the map only now points into starts from today.
  const extra = repos.filter((r) => !checked.commits[r]);
  const commits = { ...checked.commits, ...(extra.length ? (await baseline(root, extra)).commits : {}) };
  const cache = new Map<string, Promise<string>>();
  const alive = new Set(map.traces.map((t) => t.id));
  const marks: Record<string, string> = {};
  for (const [id, m] of Object.entries(checked.traces ?? {})) if (alive.has(id)) marks[id] = m;
  for (const id of traces) if (alive.has(id)) marks[id] = await traceMark(root, map, id, cache);
  return { ...map, checked: { at: checked.at, commits, ...(Object.keys(marks).length ? { traces: marks } : {}) } };
}

/**
 * Called on every save by a tool. Remembers which commit the map started from
 * (before the save date moves on), and marks the code paths just written.
 */
export async function stampSave(root: string, before: FlowMap | null, after: FlowMap, traces: string[] = []): Promise<FlowMap> {
  const same = before && JSON.stringify(before) === JSON.stringify(after);
  if (!traces.length && (after.checked || same)) return after;
  return markChecked(root, after, traces, before?.generatedAt).catch(() => after);
}

/** When nothing is left to review and everything is committed, start counting from the current commit. */
export async function settle(root: string, map: FlowMap): Promise<{ map: FlowMap; left: string[]; settled: boolean }> {
  const c = await changesSinceMap(root, map);
  const left = c.impact.traces.filter((t) => t.reach === "lines").map((t) => t.id);
  if (!c.tracked || left.length) return { map, left, settled: false };
  const repos = await reposFor(root, map);
  for (const r of repos) {
    const dirty = await git(path.join(root, r), ["status", "--porcelain", "--untracked-files=no", "--ignore-submodules"]).catch(() => "?");
    if (dirty.split("\n").some((l) => l && !/(^|\/)\.flow-diag\//.test(l.slice(3)))) return { map, left, settled: false };
  }
  return { map: { ...map, checked: await baseline(root, repos) }, left, settled: true };
}

/** Files git says were renamed since the map was checked, and where old lines are now. */
export async function movesSinceMap(root: string, map: FlowMap): Promise<Map<string, FileChange>> {
  const out = new Map<string, FileChange>();
  const { files } = await changesSinceMap(root, map).catch(() => ({ files: [] as FileChange[] }));
  for (const c of files) out.set(c.from ?? c.file, c);
  return out;
}

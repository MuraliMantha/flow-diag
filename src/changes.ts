import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { changesSince, commitBefore, filesAt, findRepos, git, headOf, isRevision, movedLine, repoOf, type FileChange } from "./git.js";
import { blockAt, CodeFile, compare, markOf, meaningful, printsOf, type Load } from "./fingerprint.js";
import { symbolsIn } from "./refs.js";
import { newLinks } from "./links.js";
import { parseRef } from "./shared/ref.js";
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
const NOTHING: Impact = { known: [], unknown: [], tests: [], other: [], journeys: [], traces: [] };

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

/** The files on disk, each read once. */
export function loader(root: string): Load {
  const seen = new Map<string, Promise<CodeFile | null>>();
  return (file) => {
    const f = refFile(file);
    let p = seen.get(f);
    if (!p) seen.set(f, (p = textAt(root, [], f).then((l) => (l ? new CodeFile(f, l) : null))));
    return p;
  };
}

/** The mark 1.0.0-rc.2 used: a hash of whole files. Still read from maps it saved. */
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
export async function impactOfChanges(root: string, map: FlowMap, files: FileChange[], opts: { repos: string[]; to?: string; from?: (repo: string) => string | undefined; skip?: ReadonlySet<string>; verdict?: ReadonlyMap<string, ReadonlySet<string>>; links?: boolean } = { repos: [] }): Promise<Impact> {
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
  // The same files before the change, to tell a new comment or blank line from new code.
  const before = new Map<string, string>();
  if (opts.from)
    await Promise.all(
      opts.repos.map(async (r) => {
        const commit = opts.from!(r);
        const mine = files.filter((c) => c.hunks?.length && texts.get(c.file) && repoOf(opts.repos, c.file) === r);
        const inside = (f: string) => (r === "." ? f : f.slice(r.length + 1));
        const old = commit ? await filesAt(path.join(root, r), commit, mine.map((c) => inside(c.from ?? c.file))) : new Map<string, string>();
        for (const c of mine) {
          const t = old.get(inside(c.from ?? c.file));
          if (t !== undefined) before.set(c.file, `\n${meaningful(t.split(/\r?\n/), c.file).join("\n")}\n`);
        }
      }),
    );
  const touched = (ref: string, trace: string, text: string): "lines" | "file" | null => {
    const known = opts.verdict?.get(trace);
    if (known) return known.has(ref) ? "lines" : null;
    const c = by.get(refFile(ref));
    if (!c) return null;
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
    const changed = (at: number) => {
      const [a, b] = span(at);
      if (!hits(a, b)) return false;
      const old = before.get(c.file);
      const block = meaningful(lines.slice(a - 1, b), c.file).join("\n");
      return !old || !block || !old.includes(`\n${block}\n`);
    };
    if (now === null) return !before.has(c.file) || changed(Math.min(line, lines.length)) ? "lines" : "file";
    if (now === line) return changed(line) ? "lines" : "file";
    const oldFits = named(now);
    const newFits = line <= lines.length && named(line);
    const spots = names.length === 0 ? [now] : oldFits === newFits ? [now, ...(line <= lines.length ? [line] : [])] : [oldFits ? now : line];
    return spots.some(changed) ? "lines" : "file";
  };
  const list = files.map((c) => c.file);
  const known = impactOf(map, [...new Set([...list, ...files.flatMap((c) => (c.from ? [c.from] : []))])], touched, opts.skip);
  // A renamed file counts once, under its new name.
  const alias = new Map(files.flatMap((c) => (c.from ? [[c.from, c.file] as const] : [])));
  const seen = new Set(known.known.map((f) => alias.get(f) ?? f));
  const now = (l: string[]) => [...new Set(l.map((f) => alias.get(f) ?? f))].filter((f) => list.includes(f) && !seen.has(f));
  const tests = now(known.tests);
  const other = now(known.other).filter((f) => !tests.includes(f));
  const aside = new Set([...tests, ...other]);
  const links = opts.links ? await newLinks(root, map, files, (f) => texts.get(f) ?? textAt(root, opts.repos, f, opts.to)) : [];
  return { ...known, known: list.filter((f) => seen.has(f)), unknown: list.filter((f) => !seen.has(f) && !aside.has(f)), tests, other, ...(links.length ? { links } : {}) };
}

/**
 * Code paths that carry their own proof: the ones whose code is exactly as it
 * was when last checked, and for the others which links point at changed code.
 * It does not matter what else changed in the file, or whether it is committed.
 */
export async function checkedPaths(root: string, map: FlowMap, load = loader(root)): Promise<{ skip: Set<string>; verdict: Map<string, Set<string>> }> {
  const skip = new Set<string>();
  const verdict = new Map<string, Set<string>>();
  const cache = new Map<string, Promise<string>>();
  await Promise.all(
    map.traces.map(async (t) => {
      const prints = printsOf(map, t.id);
      if (prints) {
        const refs = t.steps.flatMap((s) => s.code ?? []);
        const seen = await Promise.all(refs.map((r, i) => compare(load, r, prints[i]!)));
        const changed = refs.filter((_, i) => seen[i]!.state === "changed");
        if (changed.length) verdict.set(t.id, new Set(changed));
        else skip.add(t.id);
        return;
      }
      const old = map.checked?.traces?.[t.id];
      if (old && (await traceMark(root, map, t.id, cache)) === old) skip.add(t.id);
    }),
  );
  return { skip, verdict };
}

/** What changed in the code since the map was last checked against it. */
export async function changesSinceMap(root: string, map: FlowMap): Promise<Changes> {
  const f = await filesSinceMap(root, map);
  const { skip, verdict } = await checkedPaths(root, map);
  if (!f.tracked) {
    // Without git the fingerprints still know, once every code path has them.
    if (!map.traces.length || !map.traces.every((t) => printsOf(map, t.id))) return { ...f, impact: NOTHING };
    return { tracked: true, since: map.checked!.at, files: [], impact: await impactOfChanges(root, map, [], { repos: [], skip, verdict }) };
  }
  const impact = await impactOfChanges(root, map, f.files, { repos: f.repos, skip, verdict, from: (r) => f.commits[r] });
  return { tracked: true, since: f.since, files: f.files, impact };
}

interface FilesSince {
  tracked: boolean;
  why?: string;
  since?: string;
  files: FileChange[];
  repos: string[];
  commits: Record<string, string>;
}

async function filesSinceMap(root: string, map: FlowMap): Promise<FilesSince> {
  const repos = await reposFor(root, map);
  if (!repos.length) return { tracked: false, why: "This project is not in git, so changes cannot be followed.", files: [], repos, commits: {} };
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
    return { tracked: false, why: "The commit this map was made from is not in this copy of the repository.", files: [], repos, commits: {} };
  }
  files.sort((a, b) => a.file.localeCompare(b.file));
  return { tracked: true, since: checked.at, files, repos, commits: checked.commits };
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
  const starts = new Map<string, string>();
  const to = pick.commit;
  for (const r of repos) {
    const dir = path.join(root, r);
    try {
      if (to) {
        const parent = await git(dir, ["rev-parse", "--verify", "--quiet", `${to}~1`]).then((s) => s.trim(), () => EMPTY_TREE);
        files.push(...(await changesSince(root, r, parent, to)));
        starts.set(r, parent);
      } else {
        const from = pick.base ? (await git(dir, ["merge-base", pick.base, "HEAD"])).trim() : "HEAD";
        files.push(...(await changesSince(root, r, from)));
        starts.set(r, from);
      }
    } catch {
      failed.push(r);
    }
  }
  if (failed.length === repos.length) throw new Error(`Git does not know '${pick.commit ?? pick.base ?? "HEAD"}' in this project.`);
  files.sort((a, b) => a.file.localeCompare(b.file));
  return { tracked: true, files, impact: await impactOfChanges(root, map, files, { repos, links: true, from: (r) => starts.get(r), ...(to ? { to } : {}) }) };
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

/** Record that these code paths match the code as it is now, committed or not. */
export async function markChecked(root: string, map: FlowMap, traces: string[], generatedAt = map.generatedAt): Promise<FlowMap> {
  const repos = await reposFor(root, map);
  const checked = map.checked ?? (await baseline(root, repos, generatedAt));
  // A repository the map only now points into starts from today.
  const extra = repos.filter((r) => !checked.commits[r]);
  const commits = { ...checked.commits, ...(extra.length ? (await baseline(root, extra)).commits : {}) };
  const now = new Set(traces);
  const load = loader(root);
  const prints: Record<string, string> = {};
  const old: Record<string, string> = {};
  for (const t of map.traces) {
    if (now.has(t.id)) {
      const mark = await markOf(map, t.id, load);
      if (mark) prints[t.id] = mark;
    } else if (checked.prints?.[t.id] !== undefined) prints[t.id] = checked.prints[t.id]!;
    else if (checked.traces?.[t.id] !== undefined) old[t.id] = checked.traces[t.id]!;
  }
  return { ...map, checked: { at: checked.at, commits, ...(Object.keys(old).length ? { traces: old } : {}), ...(Object.keys(prints).length ? { prints } : {}) } };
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

/** When nothing is left to review, remember today's code for every code path and start counting from here. */
export async function settle(root: string, map: FlowMap): Promise<{ map: FlowMap; left: string[]; settled: boolean }> {
  const c = await changesSinceMap(root, map);
  const left = c.impact.traces.filter((t) => t.reach === "lines").map((t) => t.id);
  if (!c.tracked || left.length) return { map, left, settled: false };
  const { traces: _old, ...now } = (await markChecked(root, map, map.traces.map((t) => t.id))).checked!;
  return { map: { ...map, checked: { ...now, ...(await baseline(root, await reposFor(root, map))) } }, left, settled: true };
}

/** Files changed since the map was checked, by their old name, with where old lines are now; null when git cannot say. */
export async function movesSinceMap(root: string, map: FlowMap): Promise<Map<string, FileChange> | null> {
  const out = new Map<string, FileChange>();
  const c = await filesSinceMap(root, map).catch(() => null);
  if (!c?.tracked) return null;
  const { files } = c;
  for (const c of files) out.set(c.from ?? c.file, c);
  return out;
}

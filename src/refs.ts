import { promises as fs } from "node:fs";
import path from "node:path";
import { blockAt, movesSinceMap } from "./changes.js";
import { movedLine, type FileChange } from "./git.js";
import type { FlowMap } from "./shared/schema.js";

/**
 * Stale-reference check: every `code`/`paths` reference must point at a file
 * (or folder) inside the project, and a line number must be inside the file.
 * For trace steps, the code names in the action text should still appear near
 * the cited line; if they moved, suggest the new line.
 */

export interface StaleRef {
  where: string;
  ref: string;
  problem: string;
  suggestion?: string;
}

export interface RefReport {
  checked: number;
  stale: StaleRef[];
  /**
   * True when not one referenced file exists under the root: the map is being
   * read without its code (an example, a map shared on its own, or the wrong
   * project directory), so "stale" says nothing about the code.
   */
  noSource: boolean;
}

const REF = /^(.+?)(?::(\d+)(?:-(\d+))?)?$/;
const NEAR = 30;

export function parseRef(ref: string): { file: string; line?: number; end?: number } {
  const m = ref.trim().match(REF);
  if (!m) return { file: ref.trim() };
  return { file: m[1]!, ...(m[2] ? { line: Number(m[2]) } : {}), ...(m[3] ? { end: Number(m[3]) } : {}) };
}

/** Code names in prose: CamelCase, snake_case, dotted or called names. */
export function symbolsIn(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*/g)) {
    for (const part of m[0].split(".")) {
      const isCode = /_/.test(part) || /[a-z][A-Z]/.test(part) || /^[A-Z][a-z0-9]+[A-Z]/.test(part);
      if (isCode && part.length >= 4) out.add(part);
    }
  }
  return [...out];
}

interface Target {
  where: string;
  ref: string;
  symbols: string[];
  /** The words around the reference. */
  text?: string;
  /** Put another reference in this place. */
  set: (ref: string) => void;
}

function targets(map: FlowMap): Target[] {
  const out: Target[] = [];
  map.containers.forEach((c) => c.paths?.forEach((p, i) => out.push({ where: `container ${c.id}`, ref: p, symbols: [], set: (r) => (c.paths![i] = r) })));
  map.modules.forEach((m) => {
    m.paths?.forEach((p, i) => out.push({ where: `module ${m.id}`, ref: p, symbols: [], set: (r) => (m.paths![i] = r) }));
    m.components?.forEach((c) => c.code && out.push({ where: `module ${m.id} component ${c.name}`, ref: c.code, symbols: symbolsIn(c.name), text: c.name, set: (r) => (c.code = r) }));
  });
  map.inventory.forEach((e) => e.code && out.push({ where: `inventory ${e.kind} ${e.name}`, ref: e.code, symbols: [], set: (r) => (e.code = r) }));
  map.traces.forEach((t) =>
    t.steps.forEach((s, i) => s.code?.forEach((c, k) => out.push({ where: `trace ${t.id} step ${i + 1}`, ref: c, symbols: symbolsIn(s.action), text: s.action, set: (r) => (s.code![k] = r) }))),
  );
  return out;
}

export async function checkRefs(root: string, map: FlowMap): Promise<RefReport> {
  const files = new Map<string, Promise<{ kind: "file"; lines: string[] } | { kind: "dir" } | { kind: "missing" }>>();
  const load = (abs: string) => {
    let p = files.get(abs);
    if (!p) {
      p = (async () => {
        try {
          const stat = await fs.stat(abs);
          if (stat.isDirectory()) return { kind: "dir" as const };
          if (stat.size > 5_000_000) return { kind: "file" as const, lines: [] };
          return { kind: "file" as const, lines: (await fs.readFile(abs, "utf8")).split(/\r?\n/) };
        } catch {
          return { kind: "missing" as const };
        }
      })();
      files.set(abs, p);
    }
    return p;
  };

  const stale: StaleRef[] = [];
  const all = targets(map);
  for (const t of all) {
    const { file, line } = parseRef(t.ref);
    const abs = path.resolve(root, file);
    const rel = path.relative(root, abs);
    if (path.isAbsolute(file) || rel.startsWith("..") || path.isAbsolute(rel)) {
      stale.push({ where: t.where, ref: t.ref, problem: "points outside the project; use a path relative to the project root" });
      continue;
    }
    const got = await load(abs);
    if (got.kind === "missing") {
      stale.push({ where: t.where, ref: t.ref, problem: "file not found" });
      continue;
    }
    if (got.kind === "dir" || line === undefined || got.lines.length === 0) continue;
    if (line < 1 || line > got.lines.length) {
      stale.push({ where: t.where, ref: t.ref, problem: `line ${line} is past the end of the file (${got.lines.length} lines)`, ...suggest(got.lines, t.symbols, file) });
      continue;
    }
    if (t.symbols.length === 0) continue;
    const lo = Math.max(0, line - 1 - NEAR);
    const hi = Math.min(got.lines.length, line + NEAR);
    const window = got.lines.slice(lo, hi).join("\n");
    if (t.symbols.some((s) => window.includes(s))) continue;
    const hint = suggest(got.lines, t.symbols, file);
    // Only flag when a named symbol exists elsewhere in the file: prose may name things that are not in this file.
    if (hint.suggestion) stale.push({ where: t.where, ref: t.ref, problem: `none of ${t.symbols.slice(0, 3).join(", ")} appear within ${NEAR} lines of line ${line}`, ...hint });
  }
  const noSource = all.length > 0 && stale.length === all.length && stale.every((s) => s.problem === "file not found");
  return { checked: all.length, stale, noSource };
}

function suggest(lines: string[], symbols: string[], file: string): { suggestion?: string } {
  for (const s of symbols) {
    const def = lines.findIndex((l) => new RegExp(`\\b(def|class|function|const|let|var|async def|export (default )?(function|class|const))\\s+${s}\\b`).test(l));
    if (def !== -1) return { suggestion: `${file}:${def + 1}` };
  }
  for (const s of symbols) {
    const any = lines.findIndex((l) => l.includes(s));
    if (any !== -1) return { suggestion: `${file}:${any + 1}` };
  }
  return {};
}

// --- repair --------------------------------------------------------------------

export interface LinkMove {
  where: string;
  from: string;
  to: string;
  /** Why this is the right place, in plain words. */
  why: string;
}
export interface RepairPlan {
  moves: LinkMove[];
  /** Outdated links that a person or an agent has to look at. */
  review: StaleRef[];
  /** The map with the moves applied. */
  map: FlowMap;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Every line that defines this name. */
function definitions(lines: string[], name: string): number[] {
  const n = escape(name);
  const re = new RegExp(`^\\s*(?:export\\s+|default\\s+|public\\s+|private\\s+|protected\\s+|static\\s+|async\\s+|abstract\\s+)*(?:def|class|function\\*?|interface|type|enum|const|let|var|func|fn|struct|trait)\\s+${n}\\b`);
  // A method in a braces language: "create(order) {", never a call that ends a statement.
  const method = new RegExp(`^\\s+(?:public\\s+|private\\s+|protected\\s+|static\\s+|async\\s+)*${n}\\s*\\([^;]*\\)\\s*(?::[^;{]+)?\\{\\s*$`);
  const out: number[] = [];
  lines.forEach((l, i) => (re.test(l) || (method.test(l) && !/^\s*(?:if|for|while|switch|catch|return)\b/.test(l))) && out.push(i + 1));
  return out;
}

/**
 * The one place an outdated link can mean, or null. Only names written as code
 * in the step count, and only when the file defines them exactly once.
 */
function onlyPlace(lines: string[], text: string): { line: number; name: string } | null {
  // "Orders.create": the method, inside the only class of that name.
  const pairs = [...text.matchAll(/\b([A-Z][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)/g)];
  const found = new Map<number, string>();
  const covered = new Set<string>();
  for (const [, cls, method] of pairs) {
    const at = definitions(lines, cls!);
    if (at.length !== 1) continue;
    const [from, to] = blockAt(lines, at[0]!);
    const inside = definitions(lines, method!).filter((l) => l > from && l <= to);
    if (inside.length > 1) return null;
    if (inside.length === 1) {
      found.set(inside[0]!, `${cls}.${method}`);
      covered.add(cls!).add(method!);
    }
  }
  for (const name of symbolsIn(text)) {
    if (covered.has(name)) continue;
    const at = definitions(lines, name);
    if (at.length > 1) return null;
    if (at.length === 1) found.set(at[0]!, name);
  }
  if (found.size !== 1) return null;
  const [line, name] = [...found][0]!;
  return { line, name };
}

/**
 * Which outdated links can be moved with certainty. Uses git first (the very
 * line that was cited, wherever it is now), then the only definition of the
 * name in the step. Anything else is left for review. Nothing is written.
 */
export async function planRepair(root: string, map: FlowMap): Promise<RepairPlan> {
  const next = structuredClone(map);
  const report = await checkRefs(root, map);
  if (report.noSource) return { moves: [], review: report.stale, map };
  const stale = new Map(report.stale.map((s) => [`${s.where}\0${s.ref}`, s]));
  const moves: LinkMove[] = [];
  const review: StaleRef[] = [];
  const changed = stale.size ? await movesSinceMap(root, map) : new Map<string, FileChange>();
  const texts = new Map<string, string[] | null>();
  const load = async (file: string) => {
    if (!texts.has(file)) texts.set(file, await fs.readFile(path.join(root, file), "utf8").then((t) => t.split(/\r?\n/), () => null));
    return texts.get(file)!;
  };
  for (const t of targets(next)) {
    const s = stale.get(`${t.where}\0${t.ref}`);
    if (!s) continue;
    const { file, line, end } = parseRef(t.ref);
    const span = end && line ? end - line : 0;
    const c = changed.get(file);
    const renamed = c?.status === "renamed" && c.from === file;
    const now = renamed ? c.file : file;
    const lines = s.problem.startsWith("points outside") ? null : await load(now);
    const at = (l: number) => `${now}:${l}${span ? `-${Math.min(l + span, lines!.length)}` : ""}`;
    const move = (to: string, why: string) => {
      moves.push({ where: t.where, from: t.ref, to, why });
      t.set(to);
    };
    if (!lines) {
      review.push(s);
      continue;
    }
    if (renamed && line === undefined) {
      move(now, "git shows the file was renamed");
      continue;
    }
    // Git knows where that exact line went, and the name in the step is there.
    const moved = c?.hunks && line ? movedLine(c.hunks, line) : null;
    if (moved && (moved !== line || renamed) && moved <= lines.length) {
      const near = lines.slice(Math.max(0, moved - 1 - NEAR), moved + NEAR).join("\n");
      if (t.symbols.some((x) => new RegExp(`\\b${escape(x)}\\b`).test(near))) {
        move(at(moved), "git shows the same line moved here");
        continue;
      }
    }
    const only = t.text ? onlyPlace(lines, t.text) : null;
    if (only) move(at(only.line), `the only definition of ${only.name}`);
    else review.push(s);
  }
  return { moves, review, map: moves.length ? next : map };
}

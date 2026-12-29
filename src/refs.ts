import { promises as fs } from "node:fs";
import path from "node:path";
import { checkedPaths, loader, movesSinceMap } from "./changes.js";
import { compare, enclosing, printsOf } from "./fingerprint.js";
import { movedLine, type FileChange } from "./git.js";
import { parseRef } from "./shared/ref.js";

export { parseRef };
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

const NEAR = 30;

/** Code names in prose: CamelCase, snake_case, `Service.grant` and `provision()`. */
export function symbolsIn(text: string): string[] {
  const out = new Set<string>();
  // One plain word counts when it is written as code: called, or a member of a class.
  const plain = new Set([...text.matchAll(/\b([A-Za-z_]\w{2,})\(/g), ...text.matchAll(/\b[A-Z][A-Za-z0-9_]*[a-z][A-Za-z0-9_]*\.([a-z_]\w{2,})\b/g)].map((m) => m[1]!));
  for (const m of text.matchAll(/[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*/g)) {
    for (const part of m[0].split(".")) {
      const isCode = /_/.test(part) || /[a-z][A-Z]/.test(part) || /^[A-Z][a-z0-9]+[A-Z]/.test(part);
      if ((isCode && part.length >= 4) || plain.has(part)) out.add(part);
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
  /** The code path and the position of this link in it, for its fingerprint. */
  trace?: { id: string; n: number };
  /** The other links of the same step. */
  beside?: () => string[];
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
  for (const t of map.traces) {
    let n = 0;
    t.steps.forEach((s, i) =>
      s.code?.forEach((c, k) =>
        out.push({ where: `trace ${t.id} step ${i + 1}`, ref: c, symbols: symbolsIn(s.action), text: s.action, trace: { id: t.id, n: n++ }, beside: () => s.code!.filter((_, x) => x !== k), set: (r) => (s.code![k] = r) }),
      ),
    );
  }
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
  /** Links that only look wrong because no name in the step is near: confirmed against git below. */
  const doubt: Array<{ at: StaleRef; line: number; file: string }> = [];
  const all = targets(map);
  const code = loader(root);
  const { skip } = await checkedPaths(root, map, code);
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
    // Checked before and the same since: right, whatever the step calls it.
    const print = t.trace && printsOf(map, t.trace.id)?.[t.trace.n];
    if (print) {
      const seen = await compare(code, t.ref, print);
      if (seen.state === "same") continue;
      if (seen.state === "moved") {
        stale.push({ where: t.where, ref: t.ref, problem: `the code moved to line ${seen.line}`, suggestion: `${file}:${seen.line}` });
        continue;
      }
    } else if (t.trace && skip.has(t.trace.id)) continue;
    if (t.symbols.length === 0) continue;
    const lo = Math.max(0, line - 1 - NEAR);
    const hi = Math.min(got.lines.length, line + NEAR);
    const window = got.lines.slice(lo, hi).join("\n");
    // Far below its class heading is still inside that class.
    if (t.symbols.some((s) => window.includes(s)) || named(enclosing(got.lines, line), t.symbols)) continue;
    const hint = suggest(got.lines, t.symbols, file);
    // Only flag when a named symbol exists elsewhere in the file: prose may name things that are not in this file.
    if (hint.suggestion) {
      const at = { where: t.where, ref: t.ref, problem: `none of ${t.symbols.slice(0, 3).join(", ")} appear within ${NEAR} lines of line ${line}`, ...hint };
      stale.push(at);
      doubt.push({ at, line, file });
    }
  }
  if (doubt.length) {
    // The step names nothing nearby, but the cited line has not changed or moved since the map was checked: it is right.
    const moves = await movesSinceMap(root, map);
    if (moves)
      for (const d of doubt) {
        const c = moves.get(d.file);
        if (!c || (c.status === "changed" && c.hunks && movedLine(c.hunks, d.line) === d.line)) stale.splice(stale.indexOf(d.at), 1);
      }
  }
  const noSource = all.length > 0 && stale.length === all.length && stale.every((s) => s.problem === "file not found");
  return { checked: all.length, stale, noSource };
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const named = (heads: string[], symbols: string[]) => heads.some((h) => symbols.some((s) => new RegExp(`\\b${escape(s)}\\b`).test(h)));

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


/**
 * Which outdated links can be moved with certainty: the very same function is
 * now somewhere else in the file, or git shows where the cited line went and
 * it is still inside something the step names. A name that merely exists once
 * in the file proves nothing (a step may name several things), so that is only
 * a suggestion. Nothing is written here.
 */
export async function planRepair(root: string, map: FlowMap): Promise<RepairPlan> {
  const next = structuredClone(map);
  const report = await checkRefs(root, map);
  if (report.noSource || !report.stale.length) return { moves: [], review: report.stale, map };
  const stale = new Map(report.stale.map((s) => [`${s.where}\0${s.ref}`, s]));
  const moves: LinkMove[] = [];
  const review: StaleRef[] = [];
  const changed = (await movesSinceMap(root, map)) ?? new Map<string, FileChange>();
  const load = loader(root);
  for (const t of targets(next)) {
    const s = stale.get(`${t.where}\0${t.ref}`);
    if (!s) continue;
    const from = t.ref;
    const { file, line, end } = parseRef(from);
    const span = end && line ? end - line : 0;
    const c = changed.get(file);
    const renamed = c?.status === "renamed" && c.from === file;
    const now = renamed ? c.file : file;
    const code = s.problem.startsWith("points outside") ? null : await load(now);
    const move = (at: number | undefined, why: string): boolean => {
      const to = at === undefined ? now : `${now}:${at}${span ? `-${Math.min(at + span, code!.lines.length)}` : ""}`;
      if (to === from || t.beside?.().includes(to)) return false;
      moves.push({ where: t.where, from, to, why });
      t.set(to);
      return true;
    };
    const why = renamed ? "git shows the file was renamed" : "git shows the same line moved here";
    if (code) {
      const print = t.trace && printsOf(map, t.trace.id)?.[t.trace.n];
      if (print) {
        const at = code.find(print, span);
        if (at.length === 1 && move(at[0]!, "the same code is here now")) continue;
      } else if (line === undefined) {
        if (renamed && move(undefined, why)) continue;
      } else if (c?.hunks) {
        const at = movedLine(c.hunks, line);
        if (at && at <= code.lines.length && (!t.symbols.length ? renamed : named(enclosing(code.lines, at), t.symbols)) && move(at, why)) continue;
      }
    }
    review.push(s);
  }
  return { moves, review, map: moves.length ? next : map };
}

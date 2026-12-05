import { promises as fs } from "node:fs";
import path from "node:path";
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
}

function targets(map: FlowMap): Target[] {
  const out: Target[] = [];
  map.containers.forEach((c) => c.paths?.forEach((p) => out.push({ where: `container ${c.id}`, ref: p, symbols: [] })));
  map.modules.forEach((m) => {
    m.paths?.forEach((p) => out.push({ where: `module ${m.id}`, ref: p, symbols: [] }));
    m.components?.forEach((c) => c.code && out.push({ where: `module ${m.id} component ${c.name}`, ref: c.code, symbols: symbolsIn(c.name) }));
  });
  map.inventory.forEach((e) => e.code && out.push({ where: `inventory ${e.kind} ${e.name}`, ref: e.code, symbols: [] }));
  map.traces.forEach((t) =>
    t.steps.forEach((s, i) => s.code?.forEach((c) => out.push({ where: `trace ${t.id} step ${i + 1}`, ref: c, symbols: symbolsIn(s.action) }))),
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

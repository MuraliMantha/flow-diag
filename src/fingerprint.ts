import { createHash } from "node:crypto";
import { parseRef } from "./shared/ref.js";
import type { FlowMap } from "./shared/schema.js";

/**
 * Fingerprints: what the code behind each link looked like when it was
 * checked. One for the function around the cited line, one for the line. With
 * them "did this code change?" and "where did it go?" are lookups, not guesses.
 */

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
    s = -1;
    for (let k = i - 1, limit = indentOf(lines[i] ?? ""); k >= 0 && limit > 0; k--) {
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

/** The first line of every function and class around a line, innermost first. */
export function enclosing(lines: string[], line: number): string[] {
  const out: string[] = [];
  let i = Math.min(Math.max(line, 1), lines.length) - 1;
  while (i < lines.length - 1 && (!lines[i]!.trim() || /^\s*@/.test(lines[i]!))) i++;
  if (isDef(lines[i] ?? "")) out.push(lines[i]!);
  for (let k = i - 1, limit = indentOf(lines[i] ?? ""); k >= 0 && limit > 0; k--) {
    const l = lines[k]!;
    if (!l.trim() || indentOf(l) >= limit) continue;
    limit = indentOf(l);
    if (isDef(l) && !/^\s*@/.test(l)) out.push(l);
  }
  return out;
}

/**
 * Lines that carry meaning: no blank lines, no lines that are only a comment.
 * Indentation is dropped, except where it is part of the language.
 */
export function meaningful(lines: string[], file: string): string[] {
  const ext = file.toLowerCase().match(/\.(\w+)$/)?.[1] ?? "";
  const indented = ["py", "pyi", "yml", "yaml"].includes(ext);
  const comment = ["py", "pyi", "rb", "sh", "yml", "yaml", "tf", "toml"].includes(ext) ? /^#(?!!)/ : /^(?:\/\/|\/\*(?:(?!\*\/).)*(?:\*\/)?$|\*(?:\s|\/|$))/;
  const out: string[] = [];
  for (const l of lines) {
    const t = l.trim();
    if (!t || comment.test(t)) continue;
    out.push(indented ? l.trimEnd().replace(/\t/g, "    ") : t);
  }
  return out;
}

const COMMENT: Array<[RegExp, RegExp]> = [
  [/^(?:sql|lua|hs|elm)$/, /^--/],
  [/^(?:html?|xml|vue|svelte|md)$/, /^<!--(?:(?!-->).)*(?:-->)?$/],
  [/^(?:tsx|jsx)$/, /^\{\s*\/\*(?:(?!\*\/).)*\*\/\s*\}$/],
  [/^(?:php|rake|env|ini|conf|dockerfile|r|pl|ex|exs)$/, /^#(?![!\[])/],
];

/** Why a line says nothing on its own, or null when there is code on it. */
export function emptyAt(line: string, file: string): string | null {
  const t = line.trim();
  if (!t) return "it is blank";
  const ext = file.toLowerCase().match(/\.(\w+)$/)?.[1] ?? "";
  if (/^[)}\]]+[;,]?$/.test(t) || (/^(?:rb|lua)$/.test(ext) && t === "end")) return "only a closing bracket is there";
  if (!meaningful([line], file).length || COMMENT.some(([e, re]) => e.test(ext) && re.test(t))) return "only a comment is there";
  return null;
}

const short = (s: string) => createHash("sha1").update(s).digest("hex").slice(0, 8);
const GONE = "--------";

/** A file read once, with an index to find lines again. */
export class CodeFile {
  private at?: Map<string, number[]>;
  constructor(
    readonly file: string,
    readonly lines: string[],
  ) {}

  /** 16 characters: the function (8) and the line (8). A link without a line stands for the whole file. */
  print(line?: number, end?: number): string {
    if (line === undefined) return short(meaningful(this.lines, this.file).join("\n")) + GONE;
    if (line > this.lines.length) return GONE + GONE;
    const [a, b] = blockAt(this.lines, line);
    const block = this.lines.slice(Math.min(a, line) - 1, Math.max(b, end ?? line));
    return short(meaningful(block, this.file).join("\n")) + short(this.lines[line - 1]!.trim());
  }

  /** Lines whose text and function are exactly the ones in this fingerprint. */
  find(print: string, span = 0): number[] {
    if (!this.at) {
      this.at = new Map();
      this.lines.forEach((l, i) => {
        const k = short(l.trim());
        const list = this.at!.get(k);
        if (list) list.push(i + 1);
        else this.at!.set(k, [i + 1]);
      });
    }
    return (this.at.get(print.slice(8)) ?? []).filter((n) => this.print(n, span ? n + span : undefined) === print);
  }
}

export type Load = (file: string) => Promise<CodeFile | null>;

/** Every link of a code path, in order. */
export const traceRefs = (map: FlowMap, id: string): string[] => map.traces.find((t) => t.id === id)?.steps.flatMap((s) => s.code ?? []) ?? [];

export async function printOf(load: Load, ref: string): Promise<string> {
  const { file, line, end } = parseRef(ref);
  return (await load(file))?.print(line, end) ?? GONE + GONE;
}

/** What to remember about a code path: the fingerprint of each of its links. */
export async function markOf(map: FlowMap, id: string, load: Load): Promise<string> {
  return (await Promise.all(traceRefs(map, id).map((r) => printOf(load, r)))).join("");
}

export type Seen =
  | { state: "same" }
  /** The very same function, somewhere else in the file. */
  | { state: "moved"; line: number }
  | { state: "changed" };

/** Compare one link with its fingerprint. */
export async function compare(load: Load, ref: string, print: string): Promise<Seen> {
  const { file, line, end } = parseRef(ref);
  const f = await load(file);
  if (!f) return { state: "changed" };
  if (f.print(line, end) === print) return { state: "same" };
  if (line === undefined) return { state: "changed" };
  const at = f.find(print, end ? end - line : 0);
  return at.length === 1 ? { state: "moved", line: at[0]! } : at.length ? { state: "same" } : { state: "changed" };
}

/** The remembered fingerprints of a code path, one per link; null when they do not fit its links any more. */
export function printsOf(map: FlowMap, id: string): string[] | null {
  const mark = map.checked?.prints?.[id];
  if (mark === undefined) return null;
  const list = mark.match(/.{16}/g) ?? [];
  return list.length === traceRefs(map, id).length ? list : null;
}

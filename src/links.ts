import { promises as fs } from "node:fs";
import path from "node:path";
import type { FileChange } from "./git.js";
import { fileKinds } from "./shared/filekind.js";
import { refFile, type AreaLink } from "./shared/impact.js";
import type { FlowMap } from "./shared/schema.js";

/** What a line of code pulls in: "./x" for JavaScript and TypeScript, "a/b" for Python. */
export function importsIn(line: string, file: string): string[] {
  if (/\.pyi?$/.test(file)) {
    const from = line.match(/^\s*from\s+(\.*)([\w.]*)\s+import\s+([\w, ()]+)/);
    if (from) {
      const up = from[1]!.length ? `./${"../".repeat(from[1]!.length - 1)}` : "";
      const base = `${up}${from[2]!.replace(/\./g, "/")}`;
      const names = from[3]!.replace(/[()]/g, "").split(",").map((n) => n.trim().split(/\s+as\s+/)[0]!).filter(Boolean);
      return [base, ...names.map((n) => `${base.replace(/\/$/, "")}/${n}`)].filter(Boolean);
    }
    const plain = line.match(/^\s*import\s+([\w., ]+)/);
    return plain ? plain[1]!.split(",").map((n) => n.trim().split(/\s+as\s+/)[0]!.replace(/\./g, "/")).filter(Boolean) : [];
  }
  if (/\.(?:[cm]?[jt]sx?|vue|svelte)$/.test(file)) {
    if (/^\s*(?:\/\/|\*|\/\*)/.test(line)) return [];
    return [...line.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)(["'])([^"']+)\1/g)].map((m) => m[2]!);
  }
  return [];
}

const ENDINGS = ["", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".vue", ".svelte", ".py", "/index.ts", "/index.tsx", "/index.js", "/__init__.py"];
const MAX_FILES = 300;

/**
 * Business areas that start using another area in this change. A link counts
 * only when a new line imports a file that exists here, both files belong to
 * areas on the map, and the map does not have the link yet.
 */
export async function newLinks(root: string, map: FlowMap, files: FileChange[], read: (file: string) => string[] | null | Promise<string[] | null>): Promise<AreaLink[]> {
  const kind = fileKinds(map.project.ignore);
  const places = map.modules.flatMap((m) => (m.paths ?? []).map((p) => ({ path: refFile(p), domain: m.domain }))).filter((p) => p.path && p.path !== ".").sort((a, b) => b.path.length - a.path.length);
  const areaOf = (f: string) => places.find((p) => f === p.path || f.startsWith(`${p.path}/`))?.domain;
  const domainOf = new Map(map.modules.map((m) => [m.id, m.domain]));
  const drawn = new Set<string>();
  for (const e of [...map.edges, ...map.traces.flatMap((t) => t.steps)]) {
    const a = domainOf.get(e.from);
    const b = domainOf.get(e.to);
    if (a && b) drawn.add(`${a}>${b}`);
  }
  const seen = new Map<string, Promise<boolean>>();
  const isFile = (f: string) => {
    let p = seen.get(f);
    if (!p) seen.set(f, (p = fs.stat(path.join(root, f)).then((s) => s.isFile(), () => false)));
    return p;
  };
  const resolve = async (spec: string, from: string): Promise<string | undefined> => {
    const dir = path.posix.dirname(from);
    const starts: string[] = [];
    if (spec.startsWith(".")) starts.push(path.posix.join(dir, spec));
    else {
      const bare = spec.replace(/^[@~]\//, "");
      // Another package, or a folder name written from some folder above.
      for (let d = dir; ; d = path.posix.dirname(d)) {
        starts.push(path.posix.join(d, bare), ...(bare === spec ? [] : [path.posix.join(d, "src", bare)]));
        if (d === "." || d === "/") break;
      }
    }
    for (const s of starts) {
      if (s.startsWith("..") || !areaOf(s)) continue;
      const names = [s, ...(/\.[cm]?js$/.test(s) ? [s.replace(/js$/, "ts")] : [])];
      for (const n of names) for (const e of ENDINGS) if (await isFile(n + e)) return n + e;
    }
    return undefined;
  };

  const out = new Map<string, AreaLink>();
  const look = files.filter((c) => c.status !== "deleted" && (c.hunks || c.status === "added") && kind(c.file) === "code" && areaOf(c.file)).slice(0, MAX_FILES);
  await Promise.all(
    look.map(async (c) => {
      const lines = await read(c.file);
      if (!lines) return;
      const from = areaOf(c.file)!;
      const isNew = (n: number) => !c.hunks || c.hunks.some((h) => n >= h.newStart && n < h.newStart + h.newCount);
      const added = new Map<string, true>();
      const before = new Set<string>();
      for (const [i, l] of lines.entries()) {
        for (const spec of importsIn(l, c.file)) {
          const file = await resolve(spec, c.file);
          const to = file && areaOf(file);
          if (!to || to === from) continue;
          if (isNew(i + 1)) added.set(to, true);
          else before.add(to);
        }
      }
      for (const to of added.keys()) if (!before.has(to) && !drawn.has(`${from}>${to}`) && !out.has(`${from}>${to}`)) out.set(`${from}>${to}`, { from, to, file: c.file });
    }),
  );
  const name = (id: string) => map.domains.find((d) => d.id === id)?.name ?? id;
  return [...out.values()].map((l) => ({ ...l, from: name(l.from), to: name(l.to) })).sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
}

import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { ArchLevel } from "./shared/arch.js";
import { architectureMarkdown, architectureMermaid, processMermaid, traceMermaid } from "./shared/mermaid.js";
import type { FlowMap } from "./shared/schema.js";
import { filesAt, git } from "./git.js";
import { DIRS, fromFiles, isSplitIndex } from "./split.js";
import { MAP_DIR, MAP_FILE, parseMap } from "./store.js";

export const EXPORT_DIR = "export";
export const MARKDOWN_FILE = "ARCHITECTURE.md";

/** Mermaid for one view: architecture (level 0-2), a trace or a process. Throws a readable error for unknown ids. */
export function mermaidFor(map: FlowMap, view: "architecture" | "trace" | "process", id?: string, level?: number): string {
  if (view === "trace") {
    const t = map.traces.find((x) => x.id === id);
    if (!t) throw new Error(`Unknown trace '${id ?? ""}'. Traces: ${map.traces.slice(0, 30).map((x) => x.id).join(", ")}`);
    return traceMermaid(map, t);
  }
  if (view === "process") {
    const p = map.processes.find((x) => x.id === id);
    if (!p) throw new Error(`Unknown process '${id ?? ""}'. Processes: ${map.processes.slice(0, 30).map((x) => x.id).join(", ")}`);
    return processMermaid(map, p);
  }
  const lv = (level ?? 1) as ArchLevel;
  if (![0, 1, 2].includes(lv)) throw new Error("Architecture export supports level 0 (context), 1 (containers) or 2 (domains).");
  return architectureMermaid(map, lv, lv === 2 ? id : undefined);
}

/** Write .flow-diag/export/ARCHITECTURE.md; returns its path and size. */
export async function writeMarkdownExport(root: string, map: FlowMap): Promise<{ file: string; bytes: number }> {
  const dir = path.join(root, MAP_DIR, EXPORT_DIR);
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, MARKDOWN_FILE);
  const md = architectureMarkdown(map);
  await fs.writeFile(file, md, "utf8");
  return { file, bytes: Buffer.byteLength(md) };
}

const run = promisify(execFile);

/** The map as committed at a git revision (default HEAD), parsed and upgraded to the current format. */
export async function readGitMap(root: string, ref = "HEAD"): Promise<FlowMap> {
  if (!/^[A-Za-z0-9_./~^@{}-]+$/.test(ref) || ref.startsWith("-")) throw new Error(`Not a git revision: '${ref}'`);
  let out: string;
  const dir = `${MAP_DIR}/`;
  try {
    ({ stdout: out } = await run("git", ["show", `${ref}:./${MAP_DIR}/${MAP_FILE}`], { cwd: root, maxBuffer: 64 * 1024 * 1024, windowsHide: true }));
  } catch (err) {
    const msg = String((err as { stderr?: string }).stderr ?? (err as Error).message).trim().split("\n")[0];
    throw new Error(`No map at ${ref}: ${msg}`);
  }
  let index: unknown;
  try {
    index = JSON.parse(out);
  } catch {
    index = null;
  }
  if (isSplitIndex(index)) {
    const names = (await git(root, ["ls-tree", "-r", "-z", "--name-only", ref, "--", ...Object.values(DIRS).map((d) => `${dir}${d}`)])).split("\0").filter((n) => n.endsWith(".json"));
    const files = await filesAt(root, ref, names);
    const joined = fromFiles(new Map([["map.json", out], ...[...files].map(([n, t]) => [n.slice(dir.length), t] as const)]));
    if (!joined.ok) throw new Error(`The map at ${ref} is not valid:\n${joined.errors.slice(0, 10).map((e) => `  - ${e}`).join("\n")}`);
    return joined.map;
  }
  return parseMapText(out, `${ref}:${MAP_DIR}/${MAP_FILE}`);
}

export function parseMapText(text: string, where: string): FlowMap {
  let json: unknown;
  try {
    json = JSON.parse(text.replace(/^﻿/, ""));
  } catch (err) {
    throw new Error(`${where} is not valid JSON: ${(err as Error).message}`);
  }
  const r = parseMap(json);
  if (!r.ok) throw new Error(`${where} is not a valid map:\n${r.errors.slice(0, 10).map((e) => `  - ${e}`).join("\n")}`);
  return r.map;
}

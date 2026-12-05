/**
 * Compare two maps: added, removed and changed actors, containers, domains,
 * modules, processes, traces, entry points, and the containers-level
 * connections derived from the traces. Pure; used by `flow-diag diff` and the
 * viewer's "Compare with…".
 */
import { architectureGraph } from "./arch.js";
import type { FlowMap } from "./schema.js";

export const DIFF_SECTIONS = ["actors", "containers", "domains", "modules", "processes", "traces", "inventory", "connections"] as const;
export type DiffSection = (typeof DIFF_SECTIONS)[number];

export interface DiffItem {
  id: string;
  name: string;
  /** Changed fields, for changed items. */
  fields?: string[];
}

export interface SectionDiff {
  added: DiffItem[];
  removed: DiffItem[];
  changed: DiffItem[];
}

export type MapDiff = Record<DiffSection, SectionDiff>;

/** Stable JSON: object keys sorted, so key order never counts as a change. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v)
      .sort()
      .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v);
}

function compare<T>(before: T[], after: T[], key: (x: T) => string, name: (x: T) => string): SectionDiff {
  const a = new Map(before.map((x) => [key(x), x]));
  const b = new Map(after.map((x) => [key(x), x]));
  const out: SectionDiff = { added: [], removed: [], changed: [] };
  for (const [k, x] of b) if (!a.has(k)) out.added.push({ id: k, name: name(x) });
  for (const [k, x] of a) if (!b.has(k)) out.removed.push({ id: k, name: name(x) });
  for (const [k, x] of b) {
    const old = a.get(k);
    if (old === undefined || stable(old) === stable(x)) continue;
    const o = old as Record<string, unknown>;
    const n = x as Record<string, unknown>;
    const fields = [...new Set([...Object.keys(o), ...Object.keys(n)])].filter((f) => stable(o[f]) !== stable(n[f])).sort();
    out.changed.push({ id: k, name: name(x), fields });
  }
  for (const list of [out.added, out.removed, out.changed]) list.sort((p, q) => p.id.localeCompare(q.id));
  return out;
}

const byId = <T extends { id: string }>(x: T) => x.id;
const named = <T extends { name: string }>(x: T) => x.name;

export function diffMaps(before: FlowMap, after: FlowMap): MapDiff {
  const nodeName = (m: FlowMap) => {
    const g = architectureGraph(m, 1);
    const names = new Map(g.nodes.map((n) => [n.id, n.name]));
    return g.edges.map((e) => ({ id: e.id, name: `${names.get(e.from) ?? e.from} → ${names.get(e.to) ?? e.to} (${e.kind})` }));
  };
  const connections = compare(nodeName(before), nodeName(after), byId, named);
  // A connection's name is all it has; treat renamed ends as unchanged.
  connections.changed = [];
  return {
    actors: compare(before.actors, after.actors, byId, named),
    containers: compare(before.containers, after.containers, byId, named),
    domains: compare(before.domains, after.domains, byId, named),
    modules: compare(before.modules, after.modules, byId, named),
    processes: compare(before.processes, after.processes, byId, named),
    traces: compare(before.traces, after.traces, byId, named),
    inventory: compare(before.inventory, after.inventory, (e) => `${e.kind} ${e.name.trim().toLowerCase()}`, (e) => `${e.kind} ${e.name}`),
    connections,
  };
}

export function diffIsEmpty(d: MapDiff): boolean {
  return DIFF_SECTIONS.every((s) => d[s].added.length + d[s].removed.length + d[s].changed.length === 0);
}

export function diffCounts(d: MapDiff): { added: number; removed: number; changed: number } {
  let added = 0;
  let removed = 0;
  let changed = 0;
  for (const s of DIFF_SECTIONS) {
    added += d[s].added.length;
    removed += d[s].removed.length;
    changed += d[s].changed.length;
  }
  return { added, removed, changed };
}

const SECTION_TITLES: Record<DiffSection, string> = {
  actors: "Actors",
  containers: "Containers",
  domains: "Domains",
  modules: "Modules",
  processes: "Business processes",
  traces: "Traces",
  inventory: "Entry points",
  connections: "Connections (containers level)",
};

/** Plain text (also valid Markdown), for the CLI and pull request descriptions. */
export function formatDiff(d: MapDiff): string {
  if (diffIsEmpty(d)) return "No differences.\n";
  const c = diffCounts(d);
  const out = [`${c.added} added, ${c.removed} removed, ${c.changed} changed.`, ""];
  for (const s of DIFF_SECTIONS) {
    const sd = d[s];
    if (!sd.added.length && !sd.removed.length && !sd.changed.length) continue;
    out.push(`## ${SECTION_TITLES[s]}`);
    for (const x of sd.added) out.push(`+ ${x.name}${x.name === x.id ? "" : ` (${x.id})`}`);
    for (const x of sd.removed) out.push(`- ${x.name}${x.name === x.id ? "" : ` (${x.id})`}`);
    for (const x of sd.changed) out.push(`~ ${x.name}${x.name === x.id ? "" : ` (${x.id})`}: ${x.fields!.join(", ")}`);
    out.push("");
  }
  return `${out.join("\n").trim()}\n`;
}

export type DiffMark = "added" | "removed" | "changed";

/**
 * The newer map plus the actors, containers, domains and modules the diff
 * says were removed, so the architecture view can draw them as ghosts.
 */
export function withRemoved(after: FlowMap, before: FlowMap, d: MapDiff): FlowMap {
  const gone = (section: "actors" | "containers" | "domains" | "modules") => new Set(d[section].removed.map((x) => x.id));
  const [a, c, dm, m] = [gone("actors"), gone("containers"), gone("domains"), gone("modules")];
  if (!a.size && !c.size && !dm.size && !m.size) return after;
  return {
    ...after,
    actors: [...after.actors, ...before.actors.filter((x) => a.has(x.id))],
    containers: [...after.containers, ...before.containers.filter((x) => c.has(x.id))],
    domains: [...after.domains, ...before.domains.filter((x) => dm.has(x.id))],
    modules: [...after.modules, ...before.modules.filter((x) => m.has(x.id))],
  };
}

/** Diff state of each architecture box (graph node ids: a:, c:, d:, m:). */
export function archMarks(nodes: ReadonlyArray<{ id: string; ref: string; type: string }>, d: MapDiff): Map<string, DiffMark> {
  const section: Record<string, "actors" | "containers" | "domains" | "modules"> = { actor: "actors", container: "containers", domain: "domains", module: "modules" };
  const out = new Map<string, DiffMark>();
  for (const n of nodes) {
    const s = section[n.type];
    if (!s) continue;
    const has = (list: DiffItem[]) => list.some((x) => x.id === n.ref);
    if (has(d[s].added)) out.set(n.id, "added");
    else if (has(d[s].removed)) out.set(n.id, "removed");
    else if (has(d[s].changed)) out.set(n.id, "changed");
  }
  return out;
}

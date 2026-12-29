/**
 * Global search over a map: processes, traces, containers, domains, modules,
 * actors and inventory entries, matched on names, endpoint paths, task names,
 * file paths and the labels inside traces and processes. Pure; the viewer
 * builds the index once per map.
 */
import type { FlowMap } from "./schema.js";

export type SearchType = "process" | "trace" | "entry" | "container" | "domain" | "module" | "actor";

export const SEARCH_TYPES: readonly SearchType[] = ["process", "trace", "entry", "container", "domain", "module", "actor"];

export const SEARCH_TYPE_NAMES: Record<SearchType, string> = {
  process: "Journeys",
  trace: "Code paths",
  entry: "Starting points",
  container: "What runs",
  domain: "Business areas",
  module: "Code modules",
  actor: "People and callers",
};

/** Where a result goes when chosen. */
export type SearchTarget =
  | { view: "process"; id: string; node?: string }
  | { view: "trace"; id: string; step?: number }
  | { view: "architecture"; id: string }
  | { view: "inventory"; query: string };

export interface SearchItem {
  type: SearchType;
  key: string;
  title: string;
  sub?: string;
  /** Primary text (names, endpoint paths): scores higher. */
  primary: string[];
  /** Secondary text (labels, actions, file paths). */
  secondary: string[];
  target: SearchTarget;
}

export interface SearchHit {
  item: SearchItem;
  score: number;
  /** The text that matched, when it is not the title. */
  matched?: string;
}

const lower = (s: string) => s.toLowerCase();
const entryKeyOf = (e: { kind: string; name: string }) => `${e.kind} ${e.name.trim().toLowerCase()}`;

export function buildIndex(map: FlowMap): SearchItem[] {
  const items: SearchItem[] = [];
  const domainName = new Map(map.domains.map((d) => [d.id, d.name]));
  const area = (a: string) => domainName.get(a) ?? a;

  for (const p of map.processes) {
    items.push({
      type: "process",
      key: `process:${p.id}`,
      title: p.name,
      sub: area(p.area),
      primary: [p.name, p.id],
      secondary: [p.trigger.description, p.outcome, p.summary ?? "", ...p.nodes.map((n) => n.label), ...(p.rules ?? [])],
      target: { view: "process", id: p.id },
    });
  }

  // Which trace covers each inventory entry (entry first, then covers).
  const traceFor = new Map<string, string>();
  for (const t of map.traces) {
    if (t.entry && !traceFor.has(entryKeyOf(t.entry))) traceFor.set(entryKeyOf(t.entry), t.id);
  }
  for (const t of map.traces) for (const c of t.covers) if (!traceFor.has(entryKeyOf(c))) traceFor.set(entryKeyOf(c), t.id);

  for (const t of map.traces) {
    items.push({
      type: "trace",
      key: `trace:${t.id}`,
      title: t.name,
      sub: `${area(t.area)}${t.entry ? ` · ${t.entry.name}` : ""}`,
      primary: [t.name, t.id, ...(t.entry ? [t.entry.name] : []), ...t.covers.map((c) => c.name)],
      secondary: [...t.steps.flatMap((s) => [s.label, s.action, ...(s.code ?? [])])],
      target: { view: "trace", id: t.id },
    });
  }

  for (const e of map.inventory) {
    const trace = traceFor.get(entryKeyOf(e));
    items.push({
      type: "entry",
      key: `entry:${entryKeyOf(e)}`,
      title: e.name,
      sub: `${e.kind}${e.area ? ` · ${area(e.area)}` : ""}${trace ? "" : e.ignored ? " · ignored" : " · not traced"}`,
      primary: [e.name],
      secondary: [e.code ?? ""],
      target: trace ? { view: "trace", id: trace } : { view: "inventory", query: e.name },
    });
  }

  for (const c of map.containers) {
    items.push({ type: "container", key: `container:${c.id}`, title: c.name, sub: c.tech ?? c.kind, primary: [c.name, c.id], secondary: [c.summary, c.tech ?? "", ...(c.paths ?? [])], target: { view: "architecture", id: c.id } });
  }
  for (const d of map.domains) {
    items.push({ type: "domain", key: `domain:${d.id}`, title: d.name, sub: "domain", primary: [d.name, d.id], secondary: [d.summary], target: { view: "architecture", id: d.id } });
  }
  for (const m of map.modules) {
    items.push({
      type: "module",
      key: `module:${m.id}`,
      title: m.name,
      sub: `${domainName.get(m.domain) ?? m.domain} · ${map.containers.find((c) => c.id === m.container)?.name ?? m.container}`,
      primary: [m.name, m.id],
      secondary: [m.summary, ...(m.paths ?? []), ...(m.components ?? []).flatMap((c) => [c.name, c.code ?? ""])],
      target: { view: "architecture", id: m.id },
    });
  }
  for (const a of map.actors) {
    items.push({ type: "actor", key: `actor:${a.id}`, title: a.name, sub: a.kind, primary: [a.name, a.id], secondary: [a.summary ?? ""], target: { view: "architecture", id: a.id } });
  }
  return items;
}

/** Score one text against the query words: 0 = no match. */
function scoreText(text: string, q: string, words: string[]): number {
  if (!text) return 0;
  const t = lower(text);
  if (t === q) return 100;
  // Endpoint paths: "/api/x/" should find "POST /api/x/" and "/api/x".
  const bare = q.replace(/\/+$/, "");
  if (t.endsWith(` ${q}`) || t.endsWith(` ${bare}`) || t === bare) return 90;
  if (t.startsWith(q)) return 70;
  if (t.includes(q)) return 50;
  if (bare !== q && t.includes(bare)) return 45;
  if (words.length > 1 && words.every((w) => t.includes(w))) return 30;
  return 0;
}

const TYPE_BONUS: Record<SearchType, number> = { trace: 6, process: 7, entry: 5, module: 3, container: 4, domain: 3, actor: 2 };

export function search(index: SearchItem[], query: string, limitPerType = 6): Array<{ type: SearchType; hits: SearchHit[]; total: number }> {
  const q = lower(query.trim());
  if (!q) return [];
  const words = q.split(/\s+/).filter(Boolean);
  const byType = new Map<SearchType, SearchHit[]>();
  for (const item of index) {
    let best = 0;
    let matched: string | undefined;
    for (const p of item.primary) {
      const s = scoreText(p, q, words);
      if (s > best) {
        best = s;
        matched = p === item.title ? undefined : p;
      }
    }
    if (best < 50) {
      for (const p of item.secondary) {
        const s = scoreText(p, q, words) * 0.5;
        if (s > best) {
          best = s;
          matched = p;
        }
      }
    }
    if (best <= 0) continue;
    const hits = byType.get(item.type) ?? [];
    hits.push({ item, score: best + TYPE_BONUS[item.type], ...(matched ? { matched } : {}) });
    byType.set(item.type, hits);
  }
  const groups = [...byType.entries()].map(([type, hits]) => {
    hits.sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title));
    return { type, hits: hits.slice(0, limitPerType), total: hits.length, top: hits[0]!.score };
  });
  groups.sort((a, b) => b.top - a.top || SEARCH_TYPES.indexOf(a.type) - SEARCH_TYPES.indexOf(b.type));
  return groups.map(({ type, hits, total }) => ({ type, hits, total }));
}

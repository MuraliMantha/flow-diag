/** A topic, file or entry point in; plain summary, rules and code places out. Straight from the map, no guessing. */
import { refFile } from "./impact.js";
import type { FlowMap, Process, Trace } from "./schema.js";
import { buildIndex, search } from "./search.js";

export interface Explained {
  query: string;
  /** What the words were matched to. */
  matched: string[];
  journeys: Process[];
  traces: Trace[];
  /** Names of boxes with their one-line summary. */
  parts: Array<{ name: string; what: string; summary: string }>;
}

const norm = (s: string) => s.trim().toLowerCase();

export function explain(map: FlowMap, query: string, max = 5): Explained {
  const q = norm(query).replace(/\\/g, "/").replace(/:\d+(-\d+)?$/, "").replace(/^\.\//, "");
  const matched: string[] = [];
  const traces = new Map<string, Trace>();
  const journeys = new Map<string, Process>();
  const parts = new Map<string, Explained["parts"][number]>();
  if (!q) return { query, matched, journeys: [], traces: [], parts: [] };
  const viaTrace = (t: Trace) => {
    traces.set(t.id, t);
    for (const p of map.processes) if (p.traces?.includes(t.id) || p.nodes.some((n) => n.implementedBy?.some((i) => i.trace === t.id))) journeys.set(p.id, p);
  };
  const cites = (file: string) => (r: string) => {
    const f = norm(refFile(r));
    return f === file || (!file.includes("/") && f.endsWith(`/${file}`)) || f.startsWith(`${file}/`) || f.endsWith(`/${file}`);
  };

  // 1. A file or folder that the map points at.
  if (/[/.]/.test(q)) {
    const hit = cites(q);
    for (const t of map.traces) if (t.steps.some((s) => s.code?.some(hit))) viaTrace(t);
    for (const m of map.modules) if (m.paths?.some((p) => hit(p) || q.startsWith(`${norm(refFile(p))}/`))) parts.set(m.id, { name: m.name, what: "Code module", summary: m.summary });
    if (traces.size || parts.size) matched.push(`file ${query.trim()}`);
  }
  // 2. An entry point, by name with or without its method.
  if (!matched.length) {
    const bare = (s: string) => norm(s).replace(/^(get|post|put|patch|delete)\s+/, "").replace(/\/$/, "");
    for (const e of map.inventory.filter((e) => norm(e.name) === q || (q.length > 3 && bare(e.name) === bare(q)))) {
      matched.push(`${e.kind} ${e.name}`);
      const same = (r?: { kind: string; name: string }) => r?.kind === e.kind && norm(r.name) === norm(e.name);
      for (const t of map.traces) if (same(t.entry) || t.covers.some(same)) viaTrace(t);
    }
  }
  // 3. Words: names first, then text inside.
  if (!matched.length) {
    const byId = <T extends { id: string }>(l: T[], id: string) => l.find((x) => x.id === id);
    for (const { type, hits } of search(buildIndex(map), query, max)) {
      for (const { item } of hits) {
        const target = item.target;
        if (type === "process" && target.view === "process") journeys.set(target.id, byId(map.processes, target.id)!);
        else if (type === "trace" && target.view === "trace") traces.set(target.id, byId(map.traces, target.id)!);
        else if (target.view === "architecture") {
          const x = byId([...map.containers, ...map.domains, ...map.modules, ...map.actors], target.id);
          if (x) parts.set(x.id, { name: x.name, what: { container: "Running part", domain: "Business area", module: "Code module", actor: "Person or caller" }[type as "domain"] ?? type, summary: x.summary });
        }
      }
    }
    if (journeys.size || traces.size || parts.size) matched.push(`"${query.trim()}"`);
    // The code behind the best journeys.
    for (const p of [...journeys.values()].slice(0, max)) for (const id of new Set([...(p.traces ?? []), ...p.nodes.flatMap((n) => (n.implementedBy ?? []).map((i) => i.trace))])) if (traces.size < max * 2) traces.set(id, byId(map.traces, id)!);
  }
  return { query, matched, journeys: [...journeys.values()], traces: [...traces.values()].filter(Boolean), parts: [...parts.values()] };
}

export function explainText(map: FlowMap, e: Explained, max = 5): string {
  if (!e.matched.length) return `Unknown: the map says nothing about "${e.query}". That does not mean it does not exist; look in the code.`;
  const actor = (id: string) => map.actors.find((a) => a.id === id)?.name ?? id;
  const out = [`Matched ${e.matched.slice(0, 3).join(", ")}.`];
  if (e.parts.length) out.push("", "Parts:", ...e.parts.slice(0, max).map((p) => `- ${p.name} (${p.what}): ${p.summary}`));
  if (e.journeys.length) {
    out.push("", "What happens:");
    for (const p of e.journeys.slice(0, max)) {
      out.push(`- ${p.name} [${p.id}]`, `    ${actor(p.actor)}: ${p.trigger.description}`, `    Ends with: ${p.outcome}`);
      for (const r of p.rules ?? []) out.push(`    rule: ${r}`);
      const fails = p.nodes.filter((n) => n.type === "failure").map((n) => n.label);
      if (fails.length) out.push(`    can fail: ${fails.join("; ")}`);
    }
    if (e.journeys.length > max) out.push(`- ...and ${e.journeys.length - max} more: ${e.journeys.slice(max, max + 10).map((p) => p.name).join("; ")}`);
  }
  if (e.traces.length) {
    out.push("", "Where in the code:");
    for (const t of e.traces.slice(0, max)) {
      const code = [...new Set(t.steps.flatMap((s) => s.code ?? []))];
      out.push(`- ${t.name} [${t.id}]: ${code.slice(0, 6).join(", ") || "no code cited"}${code.length > 6 ? `, +${code.length - 6}` : ""}`);
    }
    if (e.traces.length > max) out.push(`- ...and ${e.traces.length - max} more`);
  }
  return out.join("\n");
}

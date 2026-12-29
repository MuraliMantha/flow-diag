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

/** Most an answer may cost: about 1,500 tokens, so an agent can afford to ask every time. */
export const EXPLAIN_MAX = 6000;

/** Rules first, then where the code is, then how it goes. Never longer than `limit` characters. */
export function explainText(map: FlowMap, e: Explained, max = 5, limit = EXPLAIN_MAX): string {
  if (!e.matched.length) return `Unknown: the map says nothing about "${e.query}". That does not mean it does not exist; look in the code.`;
  const actor = (id: string) => map.actors.find((a) => a.id === id)?.name ?? id;
  const journeys = e.journeys.slice(0, max);
  const blocks: string[][] = [];
  // A rule shared by several journeys is said once.
  const rules = new Map<string, string[]>();
  for (const p of journeys) for (const r of p.rules ?? []) rules.set(r, [...(rules.get(r) ?? []), p.name]);
  if (rules.size) blocks.push(["Rules that must stay true:", ...[...rules].map(([r, of]) => `- ${r} (${of[0]}${of.length > 1 ? ` and ${of.length - 1} more` : ""})`)]);
  if (e.traces.length) {
    const code = e.traces.slice(0, max).map((t) => {
      const refs = [...new Set(t.steps.flatMap((s) => s.code ?? []))];
      return `- ${t.name} [${t.id}]: ${refs.slice(0, 6).join(", ") || "no code cited"}${refs.length > 6 ? `, +${refs.length - 6}` : ""}`;
    });
    blocks.push(["Where in the code:", ...code, ...(e.traces.length > max ? [`- ...and ${e.traces.length - max} more`] : [])]);
  }
  if (journeys.length) {
    const what = journeys.map((p) => {
      const fails = p.nodes.filter((n) => n.type === "failure").map((n) => n.label);
      return [`- ${p.name} [${p.id}]`, `    ${actor(p.actor)}: ${p.trigger.description}`, `    Ends with: ${p.outcome}`, ...(fails.length ? [`    can fail: ${fails.join("; ")}`] : [])].join("\n");
    });
    blocks.push(["What happens:", ...what, ...(e.journeys.length > max ? [`- ...and ${e.journeys.length - max} more: ${e.journeys.slice(max, max + 10).map((p) => p.name).join("; ")}`] : [])]);
  }
  if (e.parts.length) blocks.push(["Parts:", ...e.parts.slice(0, max).map((p) => `- ${p.name} (${p.what}): ${p.summary}`)]);

  const cut = "(Shortened. Ask about one journey, file or endpoint for the rest.)";
  let out = `Matched ${e.matched.slice(0, 3).join(", ").slice(0, 300)}.`;
  for (const [head, ...lines] of blocks) {
    let block = `\n\n${head}`;
    for (const l of lines) {
      if (out.length + block.length + l.length + cut.length + 4 > limit) return `${out}${block.includes("\n- ") ? block : ""}\n\n${cut}`;
      block += `\n${l}`;
    }
    out += block;
  }
  return out;
}

/** "Before you change this": what to know about one journey, to paste into any agent. */
export function changeBrief(map: FlowMap, p: Process): string {
  const actor = map.actors.find((a) => a.id === p.actor)?.name ?? p.actor;
  const linked = new Set([...(p.traces ?? []), ...p.nodes.flatMap((n) => (n.implementedBy ?? []).map((i) => i.trace))]);
  const files = new Map<string, Set<string>>();
  for (const t of map.traces) if (linked.has(t.id)) for (const s of t.steps) for (const r of s.code ?? []) {
    const line = r.trim().match(/:(\d+(?:-\d+)?)$/)?.[1];
    const f = refFile(r);
    files.set(f, new Set([...(files.get(f) ?? []), ...(line ? [line] : [])]));
  }
  const fails = p.nodes.filter((n) => n.type === "failure");
  const out = [`# Before you change: ${p.name}`, "", `${actor}: ${p.trigger.description}`, `Must still end with: ${p.outcome}`];
  out.push("", "## Rules that must stay true", "", ...(p.rules?.length ? p.rules.map((r) => `- ${r}`) : ["- None written down. Look for them in the code before you change it."]));
  out.push("", "## Ways it can fail that must keep working", "", ...(fails.length ? fails.map((n) => `- ${n.label}`) : ["- None written down. Check what happens when a step is refused."]));
  out.push("", "## Files", "", ...(files.size ? [...files].slice(0, 40).map(([f, lines]) => `- ${f}${lines.size ? ` (line ${[...lines].slice(0, 8).join(", ")}${lines.size > 8 ? ", ..." : ""})` : ""}`) : ["- No code is linked to this journey yet."]), ...(files.size > 40 ? [`- ...and ${files.size - 40} more`] : []));
  out.push("", "The map can be behind the code: read the files first. When you are done, check the rules and the ways it can fail again, and say what you could not check.");
  return `${out.join("\n")}\n`;
}

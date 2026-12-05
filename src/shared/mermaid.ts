/**
 * Mermaid and Markdown export. The diagrams use only syntax GitHub renders
 * (flowchart and sequenceDiagram), so they paste into READMEs, issues and pull
 * requests without edits. Pure.
 */
import { architectureGraph, type ArchLevel, type ArchNode } from "./arch.js";
import type { FlowMap, Process, Trace } from "./schema.js";
import { nextOf } from "./swimlane.js";

/** A Mermaid-safe node id. */
function safeId(prefix: string, id: string): string {
  return `${prefix}_${id.replace(/[^A-Za-z0-9_]/g, "_")}`;
}

/** Text inside a quoted flowchart label. */
function label(s: string): string {
  return s.replace(/"/g, "#quot;").replace(/</g, "#lt;").replace(/>/g, "#gt;").replace(/\r?\n/g, " ").trim();
}

/** Text in a sequence-diagram message or note: no line breaks, no ';' or '#' (both end the statement). */
function seqText(s: string): string {
  return s.replace(/[\r\n]+/g, " ").replace(/;/g, ",").replace(/#/g, "").replace(/\s+/g, " ").trim() || " ";
}

const ASYNC_KINDS = new Set(["queue", "event", "webhook"]);

function archNode(n: ArchNode, id: string): string {
  const text = n.sub && n.type !== "system" ? `${label(n.name)}<br/>${label(n.sub)}` : label(n.name);
  if (n.type === "actor") return `${id}(["${text}"])`;
  if (n.kind === "database" || n.kind === "storage") return `${id}[("${text}")]`;
  if (n.kind === "queue" || n.kind === "cache") return `${id}[["${text}"]]`;
  if (n.external) return `${id}{{"${text}"}}`;
  return `${id}["${text}"]`;
}

/** Architecture at level 0 (context), 1 (containers) or 2 (domains): flowchart, top to bottom. */
export function architectureMermaid(map: FlowMap, level: ArchLevel = 1, focus?: string): string {
  const g = architectureGraph(map, level, focus);
  const ids = new Map(g.nodes.map((n, i) => [n.id, safeId("n", `${i}_${n.ref}`)]));
  const children = new Map<string, ArchNode[]>();
  for (const n of g.nodes) if (n.parent) children.set(n.parent, [...(children.get(n.parent) ?? []), n]);
  const lines = ["flowchart TB"];
  const emit = (n: ArchNode, indent: string) => {
    const id = ids.get(n.id)!;
    const kids = children.get(n.id);
    if (n.group || kids?.length) {
      lines.push(`${indent}subgraph ${id}["${label(n.name)}"]`);
      lines.push(`${indent}  direction TB`);
      for (const k of kids ?? []) emit(k, `${indent}  `);
      lines.push(`${indent}end`);
    } else lines.push(`${indent}${archNode(n, id)}`);
  };
  for (const n of g.nodes) if (!n.parent) emit(n, "  ");
  for (const e of g.edges) {
    const arrow = ASYNC_KINDS.has(e.kind) ? "-.->" : "-->";
    const text = e.traces.length ? `${e.kind} · ${e.traces.length}` : e.kind;
    lines.push(`  ${ids.get(e.from)} ${arrow}|"${label(text)}"| ${ids.get(e.to)}`);
  }
  const classes: Record<string, string[]> = { actor: [], external: [], data: [] };
  for (const n of g.nodes) {
    if (n.group) continue;
    if (n.type === "actor") classes.actor!.push(ids.get(n.id)!);
    else if (n.external) classes.external!.push(ids.get(n.id)!);
    else if (["database", "cache", "queue", "storage"].includes(n.kind)) classes.data!.push(ids.get(n.id)!);
  }
  lines.push("  classDef actor fill:#eef4ff,stroke:#2f6fd6,color:#121820");
  lines.push("  classDef external fill:#f2f4f7,stroke:#6b7684,stroke-dasharray:5 3,color:#121820");
  lines.push("  classDef data fill:#eef8ec,stroke:#3d8a35,color:#121820");
  for (const [cls, list] of Object.entries(classes)) if (list.length) lines.push(`  class ${list.join(",")} ${cls}`);
  return lines.join("\n");
}

function nameOf(map: FlowMap, id: string): { name: string; actor: boolean } {
  const a = map.actors.find((x) => x.id === id);
  if (a) return { name: a.name, actor: a.kind === "person" };
  return { name: map.containers.find((c) => c.id === id)?.name ?? map.modules.find((m) => m.id === id)?.name ?? id, actor: false };
}

/** One trace as a sequence diagram. */
export function traceMermaid(map: FlowMap, trace: Trace): string {
  const order: string[] = [];
  for (const s of trace.steps) for (const id of [s.from, s.to]) if (!order.includes(id)) order.push(id);
  const isExt = (id: string) => map.actors.some((a) => a.id === id && a.kind === "external") || map.containers.some((c) => c.id === id && (c.kind === "external" || c.external));
  const sorted = [...order.filter((id) => !isExt(id)), ...order.filter(isExt)];
  const pid = new Map(sorted.map((id, i) => [id, `p${i + 1}`]));
  const lines = ["sequenceDiagram"];
  for (const id of sorted) {
    const n = nameOf(map, id);
    lines.push(`  ${n.actor ? "actor" : "participant"} ${pid.get(id)} as ${seqText(n.name)}`);
  }
  let open: string | undefined;
  trace.steps.forEach((s, i) => {
    if (s.condition !== open) {
      if (open) lines.push("  end");
      if (s.condition) lines.push(`  opt only when ${seqText(s.condition)}`);
      open = s.condition;
    }
    const from = pid.get(s.from)!;
    const to = pid.get(s.to)!;
    if (s.async && i > 0) lines.push(`  Note over ${pid.get(sorted[0]!)},${pid.get(sorted.at(-1)!)}: later`);
    const arrow = s.kind === "return" ? "-->>" : s.async ? "-)" : "->>";
    lines.push(`  ${from}${arrow}${to}: ${i + 1}. ${seqText(s.label)}${s.confidence === "likely" ? " (likely)" : ""}`);
    if (s.returns && s.from !== s.to) lines.push(`  ${to}-->>${from}: ${seqText(s.returns)}`);
  });
  if (open) lines.push("  end");
  return lines.join("\n");
}

/** One business process as a left-to-right flowchart with a subgraph per lane. */
export function processMermaid(map: FlowMap, p: Process): string {
  const ids = new Map(p.nodes.map((n) => [n.id, safeId("s", n.id)]));
  // Lanes: own actor, else inherited from the node that leads to it, else the process actor.
  const lane = new Map<string, string>();
  const byId = new Map(p.nodes.map((n) => [n.id, n]));
  const start = p.nodes.find((n) => n.type === "start") ?? p.nodes[0]!;
  const queue: Array<[string, string]> = [[start.id, start.actor ?? p.actor]];
  while (queue.length) {
    const [id, inherited] = queue.shift()!;
    if (lane.has(id) || !byId.has(id)) continue;
    const n = byId.get(id)!;
    const l = n.actor ?? inherited;
    lane.set(id, l);
    for (const x of nextOf(n)) queue.push([x.to, l]);
  }
  for (const n of p.nodes) if (!lane.has(n.id)) lane.set(n.id, n.actor ?? "system");
  const lanes = [...new Set([p.actor, ...p.nodes.map((n) => lane.get(n.id)!)])].filter((l) => p.nodes.some((n) => lane.get(n.id) === l));
  const laneName = (l: string) => (l === "system" ? "System" : map.actors.find((a) => a.id === l)?.name ?? l);

  const shape = (n: Process["nodes"][number]) => {
    const id = ids.get(n.id)!;
    const t = label(n.label);
    if (n.type === "start") return `${id}(["${t}"])`;
    if (n.type === "end") return `${id}(["${t}"])`;
    if (n.type === "decision") return `${id}{"${t}"}`;
    if (n.type === "wait") return `${id}[/"${t}"/]`;
    return `${id}["${t}"]`;
  };
  const lines = ["flowchart LR"];
  lanes.forEach((l, i) => {
    lines.push(`  subgraph lane${i}["${label(laneName(l))}"]`);
    for (const n of p.nodes) if (lane.get(n.id) === l) lines.push(`    ${shape(n)}`);
    lines.push("  end");
  });
  for (const n of p.nodes) {
    for (const x of nextOf(n)) {
      if (!ids.has(x.to)) continue;
      lines.push(`  ${ids.get(n.id)} -->${x.when ? `|"${label(x.when)}"|` : ""} ${ids.get(x.to)}`);
    }
  }
  const of = (type: string) => p.nodes.filter((n) => n.type === type).map((n) => ids.get(n.id)!);
  lines.push("  classDef start fill:#e6f5f3,stroke:#13877d,color:#121820");
  lines.push("  classDef finish fill:#e6f5f3,stroke:#13877d,stroke-width:3px,color:#121820");
  lines.push("  classDef decision fill:#f3eefb,stroke:#7a4fc4,color:#121820");
  lines.push("  classDef failure fill:#fdeceb,stroke:#b3261e,stroke-width:2px,color:#121820");
  for (const [cls, type] of [["start", "start"], ["finish", "end"], ["decision", "decision"], ["failure", "failure"]] as const) {
    const list = of(type);
    if (list.length) lines.push(`  class ${list.join(",")} ${cls}`);
  }
  return lines.join("\n");
}

const fence = (code: string) => `\`\`\`mermaid\n${code}\n\`\`\``;

/** A Markdown architecture document: overview, containers diagram, then one section per domain. */
export function architectureMarkdown(map: FlowMap): string {
  const out: string[] = [];
  out.push(`# ${map.project.name}: architecture`, "");
  if (map.project.description) out.push(map.project.description, "");
  out.push(
    `${map.containers.length} containers, ${map.domains.length} domains, ${map.modules.length} modules, ${map.processes.length} business processes and ${map.traces.length} technical traces. Generated by flow-diag from \`.flow-diag/map.json\`; regenerate it instead of editing it.`,
    "",
  );
  out.push("## Context", "", fence(architectureMermaid(map, 0)), "");
  out.push("## Containers", "", fence(architectureMermaid(map, 1)), "");
  out.push("| Container | Kind | Tech | What it does |", "| --- | --- | --- | --- |");
  for (const c of map.containers) out.push(`| ${cell(c.name)} | ${c.kind} | ${cell(c.tech ?? "")} | ${cell(c.summary)} |`);
  out.push("");

  const traceById = new Map(map.traces.map((t) => [t.id, t]));
  const domains = [...map.domains].sort((a, b) => a.name.localeCompare(b.name));
  const areas = new Set([...map.processes.map((p) => p.area), ...map.traces.map((t) => t.area)]);
  for (const d of domains) {
    out.push(`## ${d.name}`, "", d.summary, "");
    const mods = map.modules.filter((m) => m.domain === d.id);
    if (mods.length) {
      out.push("### Modules", "");
      for (const m of mods) out.push(`- **${m.name}**${m.paths?.length ? ` (\`${m.paths.join("`, `")}\`)` : ""}: ${m.summary}`);
      out.push("");
    }
    const entries = map.inventory.filter((e) => e.area === d.id || (e.module && mods.some((m) => m.id === e.module)));
    if (entries.length) {
      out.push("### Entry points", "", "| Kind | Name | Code |", "| --- | --- | --- |");
      for (const e of entries) out.push(`| ${e.kind} | \`${cell(e.name)}\` | ${e.code ? `\`${cell(e.code)}\`` : ""} |`);
      out.push("");
    }
    const procs = map.processes.filter((p) => p.area === d.id);
    for (const p of procs) {
      out.push(`### Process: ${p.name}`, "", `**Trigger:** ${p.trigger.description} **Outcome:** ${p.outcome}`, "");
      if (p.rules?.length) out.push(...p.rules.map((r) => `- ${r}`), "");
      out.push(fence(processMermaid(map, p)), "");
      const used = [...new Set([...(p.traces ?? []), ...p.nodes.flatMap((n) => (n.implementedBy ?? []).map((i) => i.trace))])];
      for (const tid of used) {
        const t = traceById.get(tid);
        if (t) out.push(`#### Trace: ${t.name}`, "", fence(traceMermaid(map, t)), "");
      }
    }
    const loose = map.traces.filter((t) => t.area === d.id && !procs.some((p) => p.traces?.includes(t.id) || p.nodes.some((n) => n.implementedBy?.some((i) => i.trace === t.id))));
    for (const t of loose) out.push(`### Trace: ${t.name}`, "", fence(traceMermaid(map, t)), "");
  }
  // Traces and processes whose area is not a domain id.
  const other = [...areas].filter((a) => !map.domains.some((d) => d.id === a)).sort();
  for (const a of other) {
    out.push(`## ${a}`, "");
    for (const p of map.processes.filter((x) => x.area === a)) out.push(`### Process: ${p.name}`, "", fence(processMermaid(map, p)), "");
    for (const t of map.traces.filter((x) => x.area === a)) out.push(`### Trace: ${t.name}`, "", fence(traceMermaid(map, t)), "");
  }
  return `${out.join("\n").replace(/\n{3,}/g, "\n\n").trim()}\n`;
}

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");

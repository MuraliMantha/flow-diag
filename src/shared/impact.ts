/**
 * From changed files to what they affect: code paths, journeys, their steps
 * and rules. Pure: the caller says how closely each citation is touched.
 *
 *   lines   the function a step points at changed
 *   file    the same file changed, elsewhere
 *   module  another file of a module the step runs in changed
 */
import type { FlowMap } from "./schema.js";

export type Reach = "lines" | "file" | "module";
const RANK: Record<Reach, number> = { lines: 0, file: 1, module: 2 };
const closer = (a: Reach | undefined, b: Reach): Reach => (a && RANK[a] <= RANK[b] ? a : b);

export interface TraceHit {
  id: string;
  name: string;
  area: string;
  reach: Reach;
  steps: Array<{ n: number; label: string; reach: Reach }>;
}
export interface JourneyHit {
  id: string;
  name: string;
  area: string;
  reach: Reach;
  /** The steps in business words that run through the changed code. */
  steps: Array<{ id: string; label: string; reach: Reach }>;
  rules: string[];
}
export interface Impact {
  /** Changed files the map knows, because a step, entry point or module points at them. */
  known: string[];
  /** Changed files the map says nothing about. Never read this as "no impact". */
  unknown: string[];
  journeys: JourneyHit[];
  traces: TraceHit[];
}

export const refFile = (ref: string) => ref.trim().replace(/:\d+(?:-\d+)?$/, "").replace(/^\.\//, "").replace(/\/$/, "");

/** Does `path` name this file or a folder above it? */
const under = (path: string, file: string) => path !== "" && path !== "." && (file === path || file.startsWith(`${path}/`));

/**
 * `touched(ref, stepText)`: how closely a citation is touched by the change,
 * or null. `skip`: code paths already re-checked against today's code.
 */
export function impactOf(map: FlowMap, files: string[], touched: (ref: string, trace: string, text: string) => "lines" | "file" | null, skip: ReadonlySet<string> = new Set()): Impact {
  const known = new Set<string>();
  const changed = new Set(files);
  const know = (ref: string) => changed.has(refFile(ref)) && known.add(refFile(ref));
  const modules = new Set<string>();
  for (const m of map.modules) {
    m.components?.forEach((c) => c.code && know(c.code));
    for (const f of files) if (m.paths?.some((p) => under(refFile(p), f))) known.add(f), modules.add(m.id);
  }
  map.inventory.forEach((e) => e.code && know(e.code));

  const traces: TraceHit[] = [];
  for (const t of map.traces) {
    const steps: TraceHit["steps"] = [];
    t.steps.forEach((s, i) => {
      let reach: Reach | undefined;
      for (const ref of s.code ?? []) {
        know(ref);
        const r = touched(ref, t.id, `${s.action} ${s.label}`);
        if (r) reach = closer(reach, r);
      }
      if (!reach && (modules.has(s.to) || modules.has(s.from))) reach = "module";
      if (reach) steps.push({ n: i + 1, label: s.label, reach });
    });
    if (steps.length && !skip.has(t.id)) traces.push({ id: t.id, name: t.name, area: t.area, reach: steps.map((s) => s.reach).reduce(closer), steps });
  }
  const byId = new Map(traces.map((t) => [t.id, t]));

  const journeys: JourneyHit[] = [];
  for (const p of map.processes) {
    const steps: JourneyHit["steps"] = [];
    for (const n of p.nodes) {
      let reach: Reach | undefined;
      for (const i of n.implementedBy ?? [])
        for (const s of byId.get(i.trace)?.steps ?? []) if (!i.steps || i.steps.includes(s.n)) reach = closer(reach, s.reach);
      if (reach) steps.push({ id: n.id, label: n.label, reach });
    }
    // A code path linked to the journey as a whole, or through steps no box claims.
    let reach = steps.length ? steps.map((s) => s.reach).reduce(closer) : undefined;
    for (const id of new Set([...(p.traces ?? []), ...p.nodes.flatMap((n) => (n.implementedBy ?? []).map((i) => i.trace))])) {
      const t = byId.get(id);
      if (t) reach = closer(reach, t.reach);
    }
    if (reach) journeys.push({ id: p.id, name: p.name, area: p.area, reach, steps, rules: p.rules ?? [] });
  }
  const order = <T extends { reach: Reach; name: string; steps: unknown[] }>(a: T, b: T) => RANK[a.reach] - RANK[b.reach] || b.steps.length - a.steps.length || a.name.localeCompare(b.name);
  return { known: files.filter((f) => known.has(f)), unknown: files.filter((f) => !known.has(f)), journeys: journeys.sort(order), traces: traces.sort(order) };
}

export const REACH_TEXT: Record<Reach, string> = {
  lines: "the code behind it changed",
  file: "the same file changed, elsewhere",
  module: "the same module changed",
};

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** What the map can and cannot say about a change. Always printed first. */
export function impactHeadline(i: Impact): string {
  const total = i.known.length + i.unknown.length;
  if (total === 0) return "No changed files.";
  const direct = i.journeys.filter((j) => j.reach === "lines").length;
  const maybe = i.journeys.length - direct;
  const said = i.known.length === 0 ? "Impact unknown: the map knows none of the changed files." : `${direct ? `${plural(direct, "journey")} affected` : "No journey directly affected"}${maybe ? `, ${maybe}${direct ? " more" : ""} possibly` : ""}.`;
  return `${said} The map knows ${i.known.length} of ${plural(total, "changed file")}.`;
}

export function impactText(i: Impact, max = 30): string {
  const out = [impactHeadline(i)];
  for (const reach of ["lines", "file", "module"] as const) {
    const list = i.journeys.filter((j) => j.reach === reach);
    if (!list.length) continue;
    out.push("", `${reach === "lines" ? "Affected" : "Possibly affected"} (${REACH_TEXT[reach]}):`);
    for (const j of list.slice(0, reach === "lines" ? max : 15)) {
      out.push(`- ${j.name} [${j.id}]`);
      if (reach !== "lines") continue;
      const steps = j.steps.filter((s) => s.reach === "lines");
      if (steps.length) out.push(`    steps: ${steps.map((s) => s.label).join("; ")}`);
      for (const r of j.rules) out.push(`    rule: ${r}`);
    }
    const more = list.length - (reach === "lines" ? max : 15);
    if (more > 0) out.push(`- ...and ${more} more`);
  }
  const loose = i.traces.filter((t) => t.reach === "lines");
  if (loose.length) out.push("", `Code paths whose code changed: ${loose.slice(0, max).map((t) => `${t.name} [${t.id}]`).join("; ")}${loose.length > max ? `; ...and ${loose.length - max} more` : ""}`);
  if (i.unknown.length) {
    out.push("", `Unknown: the map says nothing about ${plural(i.unknown.length, "changed file")}, so check them yourself:`);
    for (const f of i.unknown.slice(0, 20)) out.push(`- ${f}`);
    if (i.unknown.length > 20) out.push(`- ...and ${i.unknown.length - 20} more`);
  }
  return out.join("\n");
}

/** Text from a map or a file name, safe inside a pull request comment: no markup, links or mentions. */
export const mdSafe = (s: string) => s.replace(/[\r\n]+/g, " ").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/([\\`*_{}[\]()#|~!])/g, "\\$1").replace(/@/g, "@\u200b").replace(/(https?|www)([:.])/gi, "$1\u200b$2");

export const COMMENT_MARK = "<!-- flow-diag-impact -->";

export function impactMarkdown(i: Impact): string {
  const out = [COMMENT_MARK, "### What this change affects", "", mdSafe(impactHeadline(i))];
  const direct = i.journeys.filter((j) => j.reach === "lines");
  if (direct.length) {
    out.push("", "| Journey | Steps whose code changed |", "| --- | --- |");
    for (const j of direct.slice(0, 40)) out.push(`| ${mdSafe(j.name)} | ${j.steps.filter((s) => s.reach === "lines").map((s) => mdSafe(s.label)).join("<br>") || "–"} |`);
    if (direct.length > 40) out.push("", `...and ${direct.length - 40} more.`);
    const rules = direct.filter((j) => j.rules.length).slice(0, 40);
    if (rules.length) {
      out.push("", "<details><summary>Rules to keep true</summary>", "");
      for (const j of rules) out.push(`- **${mdSafe(j.name)}**`, ...j.rules.map((r) => `  - ${mdSafe(r)}`));
      out.push("", "</details>");
    }
  }
  const maybe = i.journeys.filter((j) => j.reach !== "lines");
  if (maybe.length) out.push("", `<details><summary>Possibly affected: ${maybe.length}</summary>`, "", ...maybe.slice(0, 60).map((j) => `- ${mdSafe(j.name)} (${REACH_TEXT[j.reach]})`), ...(maybe.length > 60 ? [`- ...and ${maybe.length - 60} more`] : []), "", "</details>");
  if (i.unknown.length) out.push("", `<details><summary>Not on the map: ${plural(i.unknown.length, "file")}. Check these yourself.</summary>`, "", ...i.unknown.slice(0, 60).map((f) => `- ${mdSafe(f)}`), ...(i.unknown.length > 60 ? [`- ...and ${i.unknown.length - 60} more`] : []), "", "</details>");
  return `${out.join("\n")}\n`;
}

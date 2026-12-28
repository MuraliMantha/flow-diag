/** Test checklist: one item for every way through a journey, failures included. */
import type { FlowMap, Process } from "./schema.js";
import { nextOf } from "./swimlane.js";

export interface PathCase {
  /** The answers given at each decision, in order. */
  choices: Array<{ question: string; answer: string }>;
  end: string;
  fails: boolean;
  /** Set when the path goes back to a step it already passed. */
  repeats?: string;
}

export const MAX_PATHS = 60;

/** Every way from start to an end. A loop is followed once, up to the step it returns to. */
export function pathsThrough(p: Process, max = MAX_PATHS): { cases: PathCase[]; more: boolean } {
  const byId = new Map(p.nodes.map((n) => [n.id, n]));
  const cases: PathCase[] = [];
  let more = false;
  const walk = (id: string, seen: string[], choices: PathCase["choices"]): void => {
    if (cases.length >= max) {
      more = true;
      return;
    }
    const n = byId.get(id);
    if (!n) return;
    if (seen.includes(id)) {
      cases.push({ choices, end: n.label, fails: false, repeats: n.label });
      return;
    }
    const next = nextOf(n);
    if (!next.length) {
      cases.push({ choices, end: n.label, fails: n.type === "failure" });
      return;
    }
    for (const b of next) walk(b.to, [...seen, id], b.when ? [...choices, { question: n.label, answer: b.when }] : choices);
  };
  const start = p.nodes.find((n) => n.type === "start") ?? p.nodes[0];
  if (start) walk(start.id, [], []);
  return { cases, more };
}

const line = (s: string) => s.replace(/\s+/g, " ").replace(/([\\`*_[\]<>])/g, "\\$1");

export function processChecklist(map: FlowMap, p: Process): string {
  const { cases, more } = pathsThrough(p);
  const actor = map.actors.find((a) => a.id === p.actor)?.name ?? p.actor;
  const out = [`## ${line(p.name)}`, "", `${line(actor)}: ${line(p.trigger.description)}`, ""];
  for (const c of cases) {
    const when = c.choices.map((x) => `${line(x.question)} **${line(x.answer)}**`).join(" → ");
    const then = c.repeats ? `goes back to "${line(c.repeats)}"` : c.fails ? `fails safely: ${line(c.end)}` : line(c.end);
    out.push(`- [ ] ${when ? `${when} → ` : ""}${then}`);
  }
  if (more) out.push("", `Only the first ${MAX_PATHS} ways are listed; this journey has more.`);
  if (p.rules?.length) out.push("", "Rules to check:", "", ...p.rules.map((r) => `- [ ] ${line(r)}`));
  return `${out.join("\n")}\n`;
}

export function mapChecklist(map: FlowMap, only?: string): string {
  const list = only ? map.processes.filter((p) => p.id === only) : [...map.processes].sort((a, b) => a.area.localeCompare(b.area) || a.name.localeCompare(b.name));
  if (only && !list.length) throw new Error(`Unknown journey '${only}'. Journeys: ${map.processes.slice(0, 30).map((x) => x.id).join(", ")}`);
  return `# Test checklist: ${line(only ? list[0]!.name : map.project.name)}\n\n${list.map((p) => processChecklist(map, p)).join("\n")}`;
}

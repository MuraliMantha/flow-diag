/** Things a finished map should answer: what carries out a decision, and what happens when someone is refused. Pure. */
import { symbolsIn } from "./ref.js";
import type { FlowMap, Process, TraceStep } from "./schema.js";

export const DECISION_TARGET = 80;

/** Decisions and failures linked to the code that makes them. */
export function decisionLinks(map: Pick<FlowMap, "processes">): { total: number; linked: number; percent: number; missing: Array<{ process: string; node: string; label: string }> } {
  const missing: Array<{ process: string; node: string; label: string }> = [];
  let total = 0;
  for (const p of map.processes)
    for (const n of p.nodes) {
      if (n.type !== "decision") continue;
      total += 1;
      if (!n.implementedBy?.length) missing.push({ process: p.id, node: n.id, label: n.label });
    }
  const linked = total - missing.length;
  return { total, linked, percent: total ? Math.floor((linked / total) * 100) : 100, missing };
}

const TOPICS: Array<[RegExp, string]> = [
  [/\b(pay|pays|paid|paying|payments?|checkout|refunds?|charged?|charges|subscribes?|invoices? (?:is|are) paid)\b/i, "payment"],
  [/\b(sign(?:s|ed|ing)?[ -]?in|log(?:s|ged|ging)?[ -]?in|passwords?|one-time code)\b/i, "sign-in"],
  [/\b(permissions?|allowed|approv(?:e|es|ed|al)|only (?:an? )?(?:admin|manager|owner)s?)\b/i, "permission"],
];

/** Why this journey should say what happens when it is refused, or null when it already does or does not need to. */
export function missingRefusal(map: FlowMap, p: Process): string | null {
  if (p.nodes.some((n) => n.type === "failure")) return null;
  const words = [p.name, p.trigger.description, ...p.nodes.map((n) => n.label), ...(p.rules ?? [])].join(" . ");
  // A nightly job about "paid" plans asks nobody for anything; one that charges a card reaches an outside service, below.
  const topic = p.trigger.kind === "schedule" ? undefined : TOPICS.find(([re]) => re.test(words))?.[1];
  if (topic) return topic;
  const outside = new Map(map.containers.filter((c) => c.kind === "external" || c.external).map((c) => [c.id, c.name]));
  const traces = new Map(map.traces.map((t) => [t.id, t]));
  for (const n of p.nodes)
    for (const i of n.implementedBy ?? []) {
      const steps = traces.get(i.trace)?.steps ?? [];
      // A message sent without waiting cannot refuse anyone.
      for (const s of steps.filter((s, k) => (!i.steps || i.steps.includes(k + 1)) && !s.async)) if (outside.has(s.to)) return `the outside service ${outside.get(s.to)}`;
    }
  return null;
}

/** Most journeys of one user that can be "most important" and still mean something. Home shows six. */
export const MAX_CORE = 8;

/** Users with too many journeys at importance 1. */
export function tooManyCore(map: FlowMap, actors?: ReadonlySet<string>): string[] {
  const count = new Map<string, number>();
  for (const p of map.processes) if (p.importance === 1) count.set(p.actor, (count.get(p.actor) ?? 0) + 1);
  return [...count]
    .filter(([id, n]) => n > MAX_CORE && (!actors || actors.has(id)))
    .map(([id, n]) => `${map.actors.find((a) => a.id === id)?.name ?? id} has ${n} journeys marked most important, so the mark means little. Keep the six or so this user lives from; give the others importance 2`);
}

/** True when most titles with a code name fit the step beside them better than their own: the titles slipped by one. */
export function titlesSlipped(steps: TraceStep[]): boolean {
  let named = 0;
  const beside = { before: 0, after: 0 };
  const says = (s: TraceStep | undefined, names: string[]) => !!s && names.some((n) => new RegExp(`(?<!\\w)${n}(?!\\w)`).test(s.action));
  steps.forEach((s, i) => {
    const names = symbolsIn(s.label);
    if (!names.length) return;
    named += 1;
    if (says(s, names)) return;
    if (says(steps[i - 1], names)) beside.before += 1;
    if (says(steps[i + 1], names)) beside.after += 1;
  });
  // One is normal: a step that hands over a job is often titled with that job.
  const most = Math.max(beside.before, beside.after);
  return most >= 2 && most > named / 2;
}

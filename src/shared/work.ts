/** How big a job is, said before it starts. Pure. */
import type { FlowMap } from "./schema.js";

export interface Work {
  total: number;
  areas: Array<{ id: string; name: string; count: number }>;
}

export function workBy(map: FlowMap, areas: string[]): Work {
  const count = new Map<string, number>();
  for (const a of areas) count.set(a, (count.get(a) ?? 0) + 1);
  return {
    total: areas.length,
    areas: [...count].map(([id, n]) => ({ id, name: map.domains.find((d) => d.id === id)?.name ?? id, count: n })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
  };
}

/** "94 code paths to re-read in 5 areas: Billing 40, ..." */
export const workText = (w: Work, one: string, many: string): string =>
  `${w.total} ${w.total === 1 ? one : many} in ${w.areas.length} area${w.areas.length === 1 ? "" : "s"}: ${w.areas.slice(0, 20).map((a) => `${a.name} [${a.id}] ${a.count}`).join(", ")}${w.areas.length > 20 ? ", ..." : ""}`;

/** From this size on, offer to do one area first and to share the work. */
export const BIG = 25;
export const SPLIT_ADVICE =
  "This is a big run. Tell the user the size first and offer to do one area. If you can run several agents: one agent per business area, each saving only its own code paths, journeys and entry points. Only one agent may change what all areas share (people, running parts, business areas, modules, links between them). Every save is remembered, so a run that stops continues where it was.";

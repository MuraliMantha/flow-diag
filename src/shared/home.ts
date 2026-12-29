/** What the home page says about a project, worked out from the map alone. Pure and dependency-free. */
import { sectionOf } from "./band-layout.js";
import type { FlowMap, Process } from "./schema.js";

export interface HomeJourney {
  id: string;
  name: string;
  area: string;
  areaName: string;
  outcome: string;
  /** Entry points (pages, endpoints, jobs...) its code paths cover. */
  entries: number;
}

export interface HomePart {
  label: string;
  items: Array<{ id: string; name: string; note: string }>;
}

const PLURAL = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function traceIds(p: Process): Set<string> {
  return new Set([...(p.traces ?? []), ...p.nodes.flatMap((n) => (n.implementedBy ?? []).map((i) => i.trace))]);
}

/**
 * The journeys to read first: the most important ones, and among equals one
 * per business area until every area had a turn. Within an area, journeys a
 * person starts come before automatic ones, then the ones that cover the most
 * entry points.
 */
export function keyJourneys(map: FlowMap, max = 6): HomeJourney[] {
  return inOrder(map, map.processes).slice(0, max);
}

/** The order holds for the journeys given: another user's journeys take no turn here. */
function inOrder(map: FlowMap, journeys: Process[]): HomeJourney[] {
  const covers = new Map(map.traces.map((t) => [t.id, new Set(t.covers.map((c) => `${c.kind} ${c.name.toLowerCase()}`))]));
  const people = new Set(map.actors.filter((a) => a.kind === "person").map((a) => a.id));
  const areaName = new Map(map.domains.map((d) => [d.id, d.name]));
  const rank = (p: Process) => p.importance ?? 2;
  const all = journeys.map((p) => {
    const entries = new Set([...traceIds(p)].flatMap((t) => [...(covers.get(t) ?? [])])).size;
    return { p, entries, person: people.has(p.actor) && p.trigger.kind === "user-action" };
  });
  all.sort((a, b) => Number(b.person) - Number(a.person) || b.entries - a.entries || a.p.name.localeCompare(b.p.name));
  const seen = new Map<string, number>();
  const turn = all.map((x) => {
    const key = `${rank(x.p)} ${x.p.area}`;
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    return { ...x, n };
  });
  return turn
    .sort((a, b) => rank(a.p) - rank(b.p) || a.n - b.n)
    .map(({ p, entries }) => ({ id: p.id, name: p.name, area: p.area, areaName: areaName.get(p.area) ?? p.area, outcome: p.outcome, entries }));
}

const PART: Array<[string, string]> = [
  ["frontend", "Apps people open"],
  ["service", "Services behind them"],
  ["worker", "Background workers"],
  ["data", "Where data is kept"],
  ["external", "Outside services"],
];

/** What the system is made of, as named lists instead of a diagram. */
export function builtFrom(map: FlowMap): HomePart[] {
  return PART.map(([section, label]) => ({
    label,
    items: map.containers
      .filter((c) => sectionOf({ type: "container", kind: c.kind, external: c.kind === "external" || c.external === true }) === section)
      .map((c) => ({ id: c.id, name: c.name, note: c.summary })),
  })).filter((p) => p.items.length);
}

/** One or two sentences with the facts of the project. */
export function headline(map: FlowMap): string {
  const people = map.actors.filter((a) => a.kind === "person").map((a) => a.name);
  const list = people.length > 4 ? `${people.slice(0, 3).join(", ")} and ${people.length - 3} more` : people.length > 1 ? `${people.slice(0, -1).join(", ")} and ${people.at(-1)}` : people[0];
  const facts = [
    map.domains.length ? PLURAL(map.domains.length, "business area") : "",
    map.processes.length ? PLURAL(map.processes.length, "journey") : "",
    map.inventory.length ? PLURAL(map.inventory.length, "entry point") : "",
  ].filter(Boolean);
  const made = facts.length > 1 ? `${facts.slice(0, -1).join(", ")} and ${facts.at(-1)}` : facts[0];
  return [list ? `Used by ${list}.` : "", made ? `It has ${made}.` : ""].filter(Boolean).join(" ");
}

export interface HomeArea {
  id: string;
  name: string;
  summary: string;
  journeys: number;
}

export function homeAreas(map: FlowMap): HomeArea[] {
  return map.domains
    .map((d) => ({ id: d.id, name: d.name, summary: d.summary, journeys: map.processes.filter((p) => p.area === d.id).length }))
    .sort((a, b) => b.journeys - a.journeys || a.name.localeCompare(b.name));
}

export interface HomeRole {
  id: string;
  name: string;
  /** Things this person can do, or things that run by themselves. */
  journeys: HomeJourney[];
}

/** Every journey under the person who starts it; what no person starts is "Runs by itself". */
export function homeRoles(map: FlowMap): HomeRole[] {
  const people = new Map(map.actors.filter((a) => a.kind === "person").map((a) => [a.id, a.name]));
  const byId = new Map(map.processes.map((p) => [p.id, p]));
  const own = new Map<string, Process[]>();
  for (const p of map.processes) {
    const role = people.has(p.actor) ? p.actor : "";
    own.set(role, [...(own.get(role) ?? []), p]);
  }
  const groups = new Map([...own].map(([role, list]) => [role, inOrder(map, list)]));
  const core = (id: string) => groups.get(id)!.filter((j) => byId.get(j.id)!.importance === 1).length;
  const roles = [...people].filter(([id]) => groups.has(id)).map(([id, name]) => ({ id, name, journeys: groups.get(id)! }));
  roles.sort((a, b) => core(b.id) - core(a.id));
  const auto = groups.get("");
  return auto ? [...roles, { id: "auto", name: "Runs by itself", journeys: auto }] : roles;
}

/**
 * The architecture view's model: which boxes are visible at each level, how
 * they nest, and the edges between them, derived from the trace hops and
 * merged per pair and kind. Pure and dependency-free so the viewer and the
 * tests share it (type-only imports from the schema keep zod out of the UI).
 *
 * Levels: 0 context, 1 containers, 2 domains (inside their containers),
 * 3 modules of one domain. A level can focus on one item (a container at L2,
 * a domain at L3); then only that item's contents and its direct neighbours
 * are shown, with the neighbours collapsed to single boxes.
 */
import type { ContainerKind, EdgeKind } from "./model.js";
import type { FlowMap } from "./schema.js";

export type ArchLevel = 0 | 1 | 2 | 3;
export const ARCH_LEVELS: readonly ArchLevel[] = [0, 1, 2, 3];
/** Plain names for the levels; the technical term is shown next to them in grey. */
export const LEVEL_NAMES: Record<ArchLevel, string> = { 0: "Big picture", 1: "What runs", 2: "Business areas", 3: "Code modules" };
export const LEVEL_TERMS: Record<ArchLevel, string> = { 0: "context", 1: "containers", 2: "domains", 3: "modules" };

export type ArchNodeType = "actor" | "system" | "container" | "domain" | "module";

export interface ArchNode {
  /** Unique within the graph: a:actor, c:container, d:domain[@container], m:module, sys. */
  id: string;
  /** The map item it stands for (actor, container, domain or module id; the project name for the system). */
  ref: string;
  type: ArchNodeType;
  /** Container kind, actor kind, 'domain', 'module' or 'system'. */
  kind: string;
  name: string;
  /** Second line: tech, or what the box is. */
  sub?: string;
  /** Group node this one sits in. */
  parent?: string;
  /** Drawn as a group (a boundary around other nodes). */
  group: boolean;
  external: boolean;
  /** Vertical tier, top to bottom: actors, frontends, services, workers, data, external. */
  tier: number;
  /** Where double-click goes. */
  drill?: { level: ArchLevel; focus?: string };
  /** A neighbour shown as one box at this level. */
  collapsed?: boolean;
  /** Actor, container and module ids this box stands for (for "what touches this"). */
  members: string[];
}

export interface ArchEdge {
  id: string;
  from: string;
  to: string;
  kind: EdgeKind;
  /** Traces with at least one hop on this edge, sorted. */
  traces: string[];
  hops: number;
  /** Also declared in map.edges. */
  declared: boolean;
  label: string;
}

export interface ArchGraph {
  level: ArchLevel;
  focus?: string;
  nodes: ArchNode[];
  edges: ArchEdge[];
}

const TIER: Record<ContainerKind, number> = {
  frontend: 1,
  service: 2,
  realtime: 2,
  worker: 3,
  scheduler: 3,
  database: 4,
  cache: 4,
  queue: 4,
  storage: 4,
  external: 5,
};
const ACTOR_TIER = 0;

const isExternal = (c: { kind: string; external?: boolean }) => c.kind === "external" || c.external === true;

/** Normalise a requested level/focus to one the map can show. */
export function resolveView(map: FlowMap, level: number | undefined, focus: string | undefined): { level: ArchLevel; focus?: string } {
  const lv = (ARCH_LEVELS as readonly number[]).includes(level ?? -1) ? (level as ArchLevel) : 1;
  if (lv === 3) {
    if (focus && map.domains.some((d) => d.id === focus)) return { level: 3, focus };
    const viaModule = focus ? map.modules.find((m) => m.id === focus) : undefined;
    if (viaModule) return { level: 3, focus: viaModule.domain };
    return { level: 2 };
  }
  if (lv === 2) {
    if (focus && map.containers.some((c) => c.id === focus && domainsIn(map, c.id).length > 0)) return { level: 2, focus };
    return { level: 2 };
  }
  return { level: lv };
}

/** Domain ids placed in a container (declared, or through their modules), sorted. */
export function domainsIn(map: FlowMap, containerId: string): string[] {
  const out = new Set<string>();
  for (const d of map.domains) if (d.containers.includes(containerId)) out.add(d.id);
  for (const m of map.modules) if (m.container === containerId) out.add(m.domain);
  return [...out].sort();
}

/** Where a map item lands at a level (for open_map ids and search). */
export function viewFor(map: FlowMap, id: string): { level: ArchLevel; focus?: string; select: string } | null {
  if (map.actors.some((a) => a.id === id)) return { level: 1, select: `a:${id}` };
  if (map.containers.some((c) => c.id === id)) return { level: 1, select: `c:${id}` };
  const d = map.domains.find((x) => x.id === id);
  if (d) return { level: 3, focus: d.id, select: `d:${d.id}` };
  const m = map.modules.find((x) => x.id === id);
  if (m) return { level: 3, focus: m.domain, select: `m:${m.id}` };
  return null;
}

export function architectureGraph(map: FlowMap, level: ArchLevel, focus?: string): ArchGraph {
  const view = resolveView(map, level, focus);
  const nodes = new Map<string, ArchNode>();
  const add = (n: ArchNode) => nodes.set(n.id, n);
  const containers = new Map(map.containers.map((c) => [c.id, c]));
  const domains = new Map(map.domains.map((d) => [d.id, d]));
  const modulesIn = (pred: (m: FlowMap["modules"][number]) => boolean) => map.modules.filter(pred).map((m) => m.id);

  for (const a of map.actors) {
    add({ id: `a:${a.id}`, ref: a.id, type: "actor", kind: a.kind, name: a.name, sub: a.kind === "person" ? "person" : a.kind === "system" ? "schedule" : "external caller", group: false, external: a.kind === "external", tier: ACTOR_TIER, members: [a.id] });
  }
  const containerNode = (c: FlowMap["containers"][number], extra: Partial<ArchNode> = {}): ArchNode => {
    const ext = isExternal(c);
    const hasDomains = domainsIn(map, c.id).length > 0;
    return {
      id: `c:${c.id}`,
      ref: c.id,
      type: "container",
      kind: ext ? "external" : c.kind,
      name: c.name,
      sub: c.tech ?? c.kind,
      group: false,
      external: ext,
      tier: ext ? TIER.external : TIER[c.kind],
      members: [c.id, ...modulesIn((m) => m.container === c.id)],
      ...(hasDomains && !ext ? { drill: { level: 2 as ArchLevel, focus: c.id } } : {}),
      ...extra,
    };
  };

  /** Map an actor, container or module id to the visible node standing for it. */
  let rep: (box: string) => string | null;
  /** Nodes that must stay even with no edges (the focus and its contents). */
  let core: Set<string> | null = null;

  if (view.level === 0) {
    add({ id: "sys", ref: map.project.name, type: "system", kind: "system", name: map.project.name, sub: "the system", group: false, external: false, tier: 2, drill: { level: 1 }, members: [...map.containers.filter((c) => !isExternal(c)).map((c) => c.id), ...map.modules.map((m) => m.id)] });
    for (const c of map.containers) if (isExternal(c)) add({ ...containerNode(c), tier: 4 });
    rep = (box) => {
      if (nodes.has(`a:${box}`)) return `a:${box}`;
      const c = containers.get(box);
      if (c) return isExternal(c) ? `c:${box}` : "sys";
      return map.modules.some((m) => m.id === box) ? "sys" : null;
    };
  } else if (view.level === 1) {
    add({ id: "sys", ref: map.project.name, type: "system", kind: "system", name: map.project.name, group: true, external: false, tier: 2, members: [] });
    for (const c of map.containers) add(containerNode(c, isExternal(c) ? {} : { parent: "sys" }));
    const moduleContainer = new Map(map.modules.map((m) => [m.id, m.container]));
    rep = (box) => (nodes.has(`a:${box}`) ? `a:${box}` : containers.has(box) ? `c:${box}` : moduleContainer.has(box) ? `c:${moduleContainer.get(box)}` : null);
  } else if (view.level === 2) {
    const focusC = view.focus;
    if (!focusC) add({ id: "sys", ref: map.project.name, type: "system", kind: "system", name: map.project.name, group: true, external: false, tier: 2, members: [] });
    for (const c of map.containers) {
      const ext = isExternal(c);
      const inside = domainsIn(map, c.id);
      const expand = !ext && inside.length > 0 && (!focusC || focusC === c.id);
      add(containerNode(c, { ...(!focusC && !ext ? { parent: "sys" } : {}), group: expand, ...(focusC && focusC !== c.id ? { collapsed: true } : {}) }));
      if (!expand) continue;
      for (const did of inside) {
        const d = domains.get(did);
        if (!d) continue;
        const members = modulesIn((m) => m.domain === did && m.container === c.id);
        add({ id: `d:${did}@${c.id}`, ref: did, type: "domain", kind: "domain", name: d.name, sub: `${members.length} module${members.length === 1 ? "" : "s"}`, parent: `c:${c.id}`, group: false, external: false, tier: 2, drill: { level: 3, focus: did }, members });
      }
    }
    if (focusC) core = new Set([...nodes.values()].filter((n) => n.id === `c:${focusC}` || n.parent === `c:${focusC}`).map((n) => n.id));
    const moduleAt = new Map(map.modules.map((m) => [m.id, m]));
    rep = (box) => {
      if (nodes.has(`a:${box}`)) return `a:${box}`;
      if (containers.has(box)) return `c:${box}`;
      const m = moduleAt.get(box);
      if (!m) return null;
      const pair = `d:${m.domain}@${m.container}`;
      return nodes.has(pair) ? pair : `c:${m.container}`;
    };
  } else {
    const focusD = view.focus!;
    const d = domains.get(focusD)!;
    add({ id: `d:${focusD}`, ref: focusD, type: "domain", kind: "domain", name: d.name, group: true, external: false, tier: 2, members: modulesIn((m) => m.domain === focusD) });
    for (const m of map.modules) {
      if (m.domain !== focusD) continue;
      add({ id: `m:${m.id}`, ref: m.id, type: "module", kind: "module", name: m.name, sub: m.tech ?? containers.get(m.container)?.name ?? m.container, parent: `d:${focusD}`, group: false, external: false, tier: TIER[containers.get(m.container)?.kind ?? "service"], members: [m.id] });
    }
    for (const other of map.domains) {
      if (other.id === focusD) continue;
      add({ id: `d:${other.id}`, ref: other.id, type: "domain", kind: "domain", name: other.name, sub: "domain", group: false, external: false, tier: 2, collapsed: true, drill: { level: 3, focus: other.id }, members: modulesIn((m) => m.domain === other.id) });
    }
    for (const c of map.containers) add(containerNode(c, { collapsed: true, members: [c.id] }));
    core = new Set([`d:${focusD}`, ...[...nodes.values()].filter((n) => n.parent === `d:${focusD}`).map((n) => n.id)]);
    const moduleAt = new Map(map.modules.map((m) => [m.id, m]));
    rep = (box) => {
      if (nodes.has(`a:${box}`)) return `a:${box}`;
      if (containers.has(box)) return `c:${box}`;
      const m = moduleAt.get(box);
      if (!m) return null;
      return m.domain === focusD ? `m:${m.id}` : `d:${m.domain}`;
    };
  }

  // A box drawn inside a group cannot also be joined to that group by an edge.
  const ancestorOf = (a: string, b: string): boolean => {
    for (let p = nodes.get(b)?.parent; p; p = nodes.get(p)?.parent) if (p === a) return true;
    return false;
  };

  const merged = new Map<string, { from: string; to: string; kind: EdgeKind; traces: Set<string>; hops: number; declared: boolean }>();
  const addEdge = (from: string | null, to: string | null, kind: EdgeKind, trace: string | null, declared: boolean) => {
    if (!from || !to || from === to || kind === "return") return;
    if (ancestorOf(from, to) || ancestorOf(to, from)) return;
    const key = `${from}>${to}:${kind}`;
    const e = merged.get(key) ?? { from, to, kind, traces: new Set<string>(), hops: 0, declared: false };
    if (trace) {
      e.traces.add(trace);
      e.hops++;
    }
    e.declared ||= declared;
    merged.set(key, e);
  };
  for (const t of map.traces) for (const s of t.steps) addEdge(rep(s.from), rep(s.to), s.kind, t.id, false);
  const repAny = (id: string): string | null => {
    const direct = rep(id);
    if (direct) return direct;
    const d = domains.get(id);
    if (!d) return null;
    if (view.level === 3) return nodes.has(`d:${id}`) ? `d:${id}` : null;
    const firstModule = map.modules.find((m) => m.domain === id);
    if (firstModule) return rep(firstModule.id);
    return d.containers[0] ? rep(d.containers[0]) : null;
  };
  for (const e of map.edges) addEdge(repAny(e.from), repAny(e.to), e.kind, null, true);

  let edges: ArchEdge[] = [...merged.entries()]
    .map(([id, e]) => ({
      id,
      from: e.from,
      to: e.to,
      kind: e.kind,
      traces: [...e.traces].sort(),
      hops: e.hops,
      declared: e.declared,
      label: e.traces.size > 0 ? `${e.kind} · ${e.traces.size}` : e.kind,
    }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  let list = [...nodes.values()];
  if (core) {
    const inCore = core;
    edges = edges.filter((e) => inCore.has(e.from) || inCore.has(e.to));
    const keep = new Set([...inCore, ...edges.flatMap((e) => [e.from, e.to])]);
    list = list.filter((n) => keep.has(n.id));
  }
  list.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { level: view.level, ...(view.focus ? { focus: view.focus } : {}), nodes: list, edges };
}

/**
 * The "Business areas" view: every domain once, as a card, with what it uses
 * around it. (architectureGraph level 2 without a focus repeats a domain in
 * every container it runs in, which is right for a document but unreadable on
 * a screen once a project has a dozen domains.)
 */
export function areasGraph(map: FlowMap): ArchGraph {
  const l1 = architectureGraph(map, 1);
  const journeys = new Map<string, number>();
  for (const p of map.processes) journeys.set(p.area, (journeys.get(p.area) ?? 0) + 1);
  const domainOf = new Map(map.modules.map((m) => [m.id, m.domain]));
  const cards: ArchNode[] = map.domains.map((d) => {
    const members = map.modules.filter((m) => m.domain === d.id).map((m) => m.id);
    const n = journeys.get(d.id) ?? 0;
    return {
      id: `d:${d.id}`,
      ref: d.id,
      type: "domain",
      kind: "domain",
      name: d.name,
      sub: n ? `${n} journey${n === 1 ? "" : "s"}` : `${members.length} module${members.length === 1 ? "" : "s"}`,
      group: false,
      external: false,
      tier: 0,
      drill: { level: 3, focus: d.id },
      members,
    };
  });
  const others = l1.nodes.filter((n) => n.type !== "system").map(({ parent: _p, ...n }) => (n.type === "container" ? { ...n, members: [n.ref] } : n));
  const ids = new Set([...cards, ...others].map((n) => n.id));
  const rep = (id: string): string | null => {
    const d = domainOf.get(id) ?? (ids.has(`d:${id}`) ? id : undefined);
    if (d) return ids.has(`d:${d}`) ? `d:${d}` : null;
    return ids.has(`a:${id}`) ? `a:${id}` : ids.has(`c:${id}`) ? `c:${id}` : null;
  };
  const merged = new Map<string, ArchEdge>();
  const add = (from: string | null, to: string | null, kind: EdgeKind, trace: string | null) => {
    if (!from || !to || from === to || kind === "return") return;
    const id = `${from}>${to}:${kind}`;
    const e = merged.get(id) ?? { id, from, to, kind, traces: [], hops: 0, declared: false, label: kind };
    if (trace) {
      if (!e.traces.includes(trace)) e.traces.push(trace);
      e.hops++;
    } else e.declared = true;
    merged.set(id, e);
  };
  for (const t of map.traces) for (const s of t.steps) add(rep(s.from), rep(s.to), s.kind, t.id);
  for (const e of map.edges) add(rep(e.from), rep(e.to), e.kind, null);
  const edges = [...merged.values()]
    .map((e) => ({ ...e, traces: [...e.traces].sort(), label: e.traces.length ? `${e.kind} · ${e.traces.length}` : e.kind }))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  return { level: 2, nodes: [...cards, ...others].sort((a, b) => (a.id < b.id ? -1 : 1)), edges };
}

/** The graph the viewer draws for a level. */
export function viewerGraph(map: FlowMap, level: ArchLevel, focus?: string): ArchGraph {
  const view = resolveView(map, level, focus);
  if (view.level === 2 && !view.focus) return areasGraph(map);
  const g = architectureGraph(map, view.level, view.focus);
  return { ...g, nodes: g.nodes.map((n) => (n.type === "domain" && n.sub === "domain" ? { ...n, sub: "business area" } : n)) };
}

export interface Crumb {
  label: string;
  level: ArchLevel;
  focus?: string;
}

/** Breadcrumb for a view; the last crumb is the current one. */
export function breadcrumb(map: FlowMap, level: ArchLevel, focus?: string): Crumb[] {
  const view = resolveView(map, level, focus);
  const crumbs: Crumb[] = [{ label: LEVEL_NAMES[0], level: 0 }];
  if (view.level >= 1) crumbs.push({ label: LEVEL_NAMES[1], level: 1 });
  if (view.level === 2) {
    const c = view.focus ? map.containers.find((x) => x.id === view.focus) : undefined;
    crumbs.push(c ? { label: c.name, level: 2, focus: c.id } : { label: LEVEL_NAMES[2], level: 2 });
  }
  if (view.level === 3) {
    crumbs.push({ label: LEVEL_NAMES[2], level: 2 });
    const d = map.domains.find((x) => x.id === view.focus);
    crumbs.push({ label: d?.name ?? view.focus ?? "", level: 3, ...(view.focus ? { focus: view.focus } : {}) });
  }
  return crumbs;
}

// --- details for the inspector --------------------------------------------------

export interface ItemRef {
  id: string;
  name: string;
}

function tracesTouching(map: FlowMap, members: ReadonlySet<string>): string[] {
  return map.traces.filter((t) => t.steps.some((s) => members.has(s.from) || members.has(s.to))).map((t) => t.id);
}

function processesFor(map: FlowMap, traceIds: ReadonlySet<string>): ItemRef[] {
  return map.processes
    .filter((p) => {
      const linked = new Set([...(p.traces ?? []), ...p.nodes.flatMap((n) => (n.implementedBy ?? []).map((i) => i.trace))]);
      return [...linked].some((t) => traceIds.has(t));
    })
    .map((p) => ({ id: p.id, name: p.name }));
}

export interface NodeDetails {
  inbound: ArchEdge[];
  outbound: ArchEdge[];
  traces: ItemRef[];
  processes: ItemRef[];
  entries: FlowMap["inventory"];
}

export function nodeDetails(map: FlowMap, graph: ArchGraph, node: ArchNode): NodeDetails {
  const members = new Set(node.members);
  const traceIds = new Set(tracesTouching(map, members));
  const domainIds = node.type === "domain" ? new Set([node.ref]) : new Set<string>();
  const entries = map.inventory.filter(
    (e) => (e.container && members.has(e.container)) || (e.module && members.has(e.module)) || (e.area && domainIds.has(e.area)),
  );
  return {
    inbound: graph.edges.filter((e) => e.to === node.id),
    outbound: graph.edges.filter((e) => e.from === node.id),
    traces: map.traces.filter((t) => traceIds.has(t.id)).map((t) => ({ id: t.id, name: t.name })),
    processes: processesFor(map, traceIds),
    entries,
  };
}

export function edgeDetails(map: FlowMap, edge: ArchEdge): { traces: ItemRef[]; processes: ItemRef[] } {
  const ids = new Set(edge.traces);
  return {
    traces: map.traces.filter((t) => ids.has(t.id)).map((t) => ({ id: t.id, name: t.name })),
    processes: processesFor(map, ids),
  };
}

/** The containers-level box (graph node id) an actor, container or module sits in. */
export function boxAtL1(map: FlowMap, id: string): string | null {
  if (map.actors.some((a) => a.id === id)) return `a:${id}`;
  if (map.containers.some((c) => c.id === id)) return `c:${id}`;
  const m = map.modules.find((x) => x.id === id);
  return m ? `c:${m.container}` : null;
}

/**
 * The containers-level connections one trace uses, with the step numbers
 * (1-based) that cross each one. Hops inside one container and returns are not
 * drawn at that level, so they are left out, as in architectureGraph.
 */
export function traceEdgesL1(map: FlowMap, traceId: string): { edges: Map<string, number[]>; nodes: Set<string>; stepEdge: Map<number, string> } {
  const edges = new Map<string, number[]>();
  const nodes = new Set<string>();
  const stepEdge = new Map<number, string>();
  const t = map.traces.find((x) => x.id === traceId);
  t?.steps.forEach((s, i) => {
    const from = boxAtL1(map, s.from);
    const to = boxAtL1(map, s.to);
    if (from) nodes.add(from);
    if (to) nodes.add(to);
    if (!from || !to || from === to || s.kind === "return") return;
    const id = `${from}>${to}:${s.kind}`;
    edges.set(id, [...(edges.get(id) ?? []), i + 1]);
    stepEdge.set(i + 1, id);
  });
  return { edges, nodes, stepEdge };
}

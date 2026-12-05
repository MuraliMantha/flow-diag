/**
 * Lays out an architecture graph with ELK (layered, top to bottom, nested
 * groups, orthogonal edges). The caller supplies the ELK instance: a Web
 * Worker in the browser, the bundled build in tests. Output coordinates are
 * absolute, so the renderer never has to walk the hierarchy.
 */
import type { ELK, ElkExtendedEdge, ElkNode } from "elkjs/lib/elk-api.js";
import type { ArchEdge, ArchGraph, ArchNode } from "./arch.js";

export const NODE_H = 58;
const GROUP_PAD_TOP = 40;
const GROUP_PAD = 20;
/** Matches the 13px / 11px fonts in the viewer. */
const NAME_CHAR_W = 7.6;
const SUB_CHAR_W = 6.6;
const LABEL_CHAR_W = 6.4;

export interface Box {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  node: ArchNode;
}

export interface Route {
  id: string;
  points: Array<{ x: number; y: number }>;
  label?: { x: number; y: number; w: number; h: number };
  edge: ArchEdge;
}

export interface ArchLayout {
  width: number;
  height: number;
  /** Groups first (outermost first), then leaf boxes: the drawing order. */
  boxes: Box[];
  routes: Route[];
}

/** True when an edge goes from a lower tier to a higher one (drawn reversed for layout). */
function isUpward(e: ArchEdge, byId: ReadonlyMap<string, ArchNode>): boolean {
  return (byId.get(e.from)?.tier ?? 0) > (byId.get(e.to)?.tier ?? 0);
}

export function nodeWidth(n: ArchNode): number {
  const text = Math.max(n.name.length * NAME_CHAR_W, (n.sub ?? "").length * SUB_CHAR_W);
  // Icon, gaps, padding, border and the drill chevron take about 92px.
  return Math.round(Math.min(300, Math.max(170, text + 92)));
}

export function labelSize(text: string): { width: number; height: number } {
  return { width: Math.round(text.length * LABEL_CHAR_W + 10), height: 18 };
}

const ROOT_OPTIONS: Record<string, string> = {
  "elk.algorithm": "layered",
  "elk.direction": "DOWN",
  "elk.hierarchyHandling": "INCLUDE_CHILDREN",
  "elk.edgeRouting": "ORTHOGONAL",
  "elk.randomSeed": "1",
  "elk.spacing.nodeNode": "36",
  "elk.layered.spacing.nodeNodeBetweenLayers": "64",
  "elk.spacing.edgeNode": "18",
  "elk.spacing.edgeEdge": "10",
  "elk.layered.spacing.edgeNodeBetweenLayers": "22",
  "elk.layered.spacing.edgeEdgeBetweenLayers": "10",
  "elk.spacing.edgeLabel": "4",
  "elk.edgeLabels.placement": "CENTER",
  "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
  "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
  "elk.layered.crossingMinimization.strategy": "LAYER_SWEEP",
  "elk.padding": "[top=24,left=24,bottom=24,right=24]",
};

/** The ELK input for a graph: sorted, so the same map always gives the same picture. */
export function toElk(graph: ArchGraph): ElkNode {
  const children = new Map<string, ElkNode[]>();
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const elkNode = (n: ArchNode): ElkNode => ({
    id: n.id,
    layoutOptions: {
      ...(n.group ? { "elk.padding": `[top=${GROUP_PAD_TOP},left=${GROUP_PAD},bottom=${GROUP_PAD},right=${GROUP_PAD}]` } : {}),
      // Callers on top, third parties at the bottom, at the top level only.
      ...(!n.parent && n.type === "actor" ? { "elk.layered.layering.layerConstraint": "FIRST" } : {}),
      ...(!n.parent && n.external && n.type === "container" ? { "elk.layered.layering.layerConstraint": "LAST" } : {}),
    },
    ...(n.group ? { children: [] } : { width: nodeWidth(n), height: NODE_H }),
  });
  const made = new Map(graph.nodes.map((n) => [n.id, elkNode(n)]));
  for (const n of graph.nodes) {
    const parent = n.parent && byId.has(n.parent) ? n.parent : "root";
    children.set(parent, [...(children.get(parent) ?? []), made.get(n.id)!]);
  }
  for (const [id, kids] of children) {
    if (id === "root") continue;
    made.get(id)!.children = kids;
  }
  for (const n of graph.nodes) {
    const e = made.get(n.id)!;
    if (n.group && (e.children ?? []).length === 0) {
      delete e.children;
      e.width = nodeWidth(n);
      e.height = NODE_H;
    }
  }
  // Layered layout puts an edge's source above its target. Pointing every edge
  // down the tiers (actors, frontends, services, workers, data, external) makes
  // the layers follow the tiers; fromElk turns reversed routes back.
  const edges: ElkExtendedEdge[] = graph.edges.map((e) => {
    const up = isUpward(e, byId);
    return { id: e.id, sources: [up ? e.to : e.from], targets: [up ? e.from : e.to] };
  });
  return { id: "root", layoutOptions: ROOT_OPTIONS, children: children.get("root") ?? [], edges };
}

/** Absolute boxes and routes from ELK's output (child and edge coordinates are relative). */
export function fromElk(graph: ArchGraph, out: ElkNode): ArchLayout {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const origin = new Map<string, { x: number; y: number }>([["root", { x: 0, y: 0 }]]);
  const groups: Box[] = [];
  const leaves: Box[] = [];
  const walk = (n: ElkNode, ox: number, oy: number, depth: number, order: Array<{ box: Box; depth: number }>) => {
    for (const c of n.children ?? []) {
      const x = ox + (c.x ?? 0);
      const y = oy + (c.y ?? 0);
      origin.set(c.id, { x, y });
      const node = byId.get(c.id);
      if (node) {
        const box = { id: c.id, x, y, w: c.width ?? 0, h: c.height ?? 0, node };
        if (node.group && (c.children ?? []).length > 0) order.push({ box, depth });
        else leaves.push(box);
      }
      walk(c, x, y, depth + 1, order);
    }
  };
  const order: Array<{ box: Box; depth: number }> = [];
  walk(out, 0, 0, 0, order);
  groups.push(...order.sort((a, b) => a.depth - b.depth).map((o) => o.box));

  const edgeById = new Map(graph.edges.map((e) => [e.id, e]));
  const routes: Route[] = [];
  const collect = (n: ElkNode) => {
    for (const e of (n.edges ?? []) as Array<ElkExtendedEdge & { container?: string }>) {
      const edge = edgeById.get(e.id);
      const section = e.sections?.[0];
      if (!edge || !section) continue;
      const o = origin.get(e.container ?? n.id) ?? { x: 0, y: 0 };
      const pts = [section.startPoint, ...(section.bendPoints ?? []), section.endPoint].map((p) => ({ x: p.x + o.x, y: p.y + o.y }));
      if (isUpward(edge, byId)) pts.reverse();
      const l = e.labels?.[0];
      routes.push({
        id: e.id,
        points: pts,
        ...(l && l.x !== undefined && l.y !== undefined ? { label: { x: l.x + o.x, y: l.y + o.y, w: l.width ?? 0, h: l.height ?? 0 } } : {}),
        edge,
      });
    }
    for (const c of n.children ?? []) collect(c);
  };
  collect(out);
  routes.sort((a, b) => (a.id < b.id ? -1 : 1));
  return { width: Math.ceil(out.width ?? 0), height: Math.ceil(out.height ?? 0), boxes: [...groups, ...leaves], routes };
}

export async function layoutArchitecture(elk: ELK, graph: ArchGraph): Promise<ArchLayout> {
  const out = await elk.layout(toElk(graph));
  return fromElk(graph, out);
}

/** A layout without the graph objects: what is worth caching (and storing between visits). */
export interface LayoutGeometry {
  width: number;
  height: number;
  boxes: Array<Omit<Box, "node">>;
  routes: Array<Omit<Route, "edge">>;
}

export function layoutGeometry(l: ArchLayout): LayoutGeometry {
  return {
    width: l.width,
    height: l.height,
    boxes: l.boxes.map(({ node: _n, ...b }) => b),
    routes: l.routes.map(({ edge: _e, ...r }) => r),
  };
}

/**
 * Put the current graph's nodes and edges back on cached geometry, so trace
 * counts, names and other details are always today's. Null when the geometry
 * does not fit the graph (an id is missing on either side).
 */
export function hydrateLayout(g: LayoutGeometry, graph: ArchGraph): ArchLayout | null {
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const edges = new Map(graph.edges.map((e) => [e.id, e]));
  const boxes: Box[] = [];
  for (const b of g.boxes) {
    const node = nodes.get(b.id);
    if (!node) return null;
    boxes.push({ ...b, node });
  }
  const routes: Route[] = [];
  for (const r of g.routes) {
    const edge = edges.get(r.id);
    if (!edge) return null;
    routes.push({ ...r, edge });
  }
  return { width: g.width, height: g.height, boxes, routes };
}

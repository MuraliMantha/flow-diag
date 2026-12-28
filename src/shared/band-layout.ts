/**
 * Lays out the architecture view in named rows: people on top, then apps,
 * services, background workers, data and outside services. A row that is full
 * continues on the next line, so the picture is as wide as the screen and
 * scrolls down, never sideways. Deterministic, dependency-free, and quick
 * enough to run on every change.
 */
import type { ArchEdge, ArchGraph, ArchNode } from "./arch.js";
import { routeGrid, wrapText, type GridEdge, type GridItem } from "./grid-route.js";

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
  edge: ArchEdge;
}

export interface Band {
  label: string;
  y: number;
  h: number;
}

export interface ArchLayout {
  width: number;
  height: number;
  /** Groups first, then leaf boxes: the drawing order. */
  boxes: Box[];
  routes: Route[];
  bands: Band[];
}

export const BAND = {
  /** Room for the row names on the left. */
  gutter: 104,
  box: 212,
  col: 244,
  minCols: 2,
  maxCols: 7,
  nameChars: 16,
} as const;

/** Columns that fit a canvas of this width at 100%. */
export function columnsFor(width: number): number {
  return Math.min(BAND.maxCols, Math.max(BAND.minCols, Math.floor((width - BAND.gutter - 40) / BAND.col)));
}

type Section = "area" | "actor" | "system" | "frontend" | "inside" | "service" | "worker" | "data" | "external" | "neighbour";

const SECTION_LABEL: Record<Section, string> = {
  area: "Business areas",
  actor: "People and callers",
  system: "The system",
  frontend: "Apps",
  inside: "Inside",
  service: "Services",
  worker: "Background workers",
  data: "Data",
  external: "Outside services",
  neighbour: "Other business areas",
};
const ORDER: Section[] = ["area", "actor", "frontend", "system", "inside", "neighbour", "service", "worker", "data", "external"];

export function sectionOf(n: Pick<ArchNode, "type" | "kind" | "external" | "parent" | "collapsed">): Section {
  if (n.type === "actor") return "actor";
  if (n.type === "system") return "system";
  if (n.type === "module") return "inside";
  if (n.type === "domain") return n.parent ? "inside" : n.collapsed ? "neighbour" : "area";
  if (n.external) return "external";
  if (n.kind === "frontend") return "frontend";
  if (n.kind === "service" || n.kind === "realtime") return "service";
  if (n.kind === "worker" || n.kind === "scheduler") return "worker";
  return "data";
}

const FAMILY: Record<string, number> = { http: 0, ws: 0, call: 1, db: 2, cache: 2, storage: 2, queue: 3, event: 3, webhook: 3, email: 4, sms: 4, push: 4 };
const family = (kind: string) => FAMILY[kind] ?? 1;

export function nodeHeight(n: Pick<ArchNode, "name" | "sub">): number {
  return Math.max(54, wrapText(n.name, BAND.nameChars).length * 17 + (n.sub ? 16 : 0) + 20);
}

/**
 * `only`: draw just these connections, without moving any box (the business
 * areas view shows lines for the selected card only).
 */
export function layoutArchitecture(graph: ArchGraph, cols = 5, only?: (e: ArchEdge) => boolean): ArchLayout {
  const groups = graph.nodes.filter((n) => n.group && graph.nodes.some((c) => c.parent === n.id));
  const groupIds = new Set(groups.map((g) => g.id));
  const leaves = graph.nodes.filter((n) => !groupIds.has(n.id));

  // Best-connected boxes first, so the important ones are on the first line. Counted by
  // connections, not traces: saving one more trace must not reshuffle the picture.
  const degree = new Map<string, number>();
  for (const e of graph.edges) for (const id of [e.from, e.to]) degree.set(id, (degree.get(id) ?? 0) + 1);
  const sections = ORDER.map((s) => ({
    s,
    nodes: leaves.filter((n) => sectionOf(n) === s).sort((a, b) => (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0) || (a.id < b.id ? -1 : 1)),
  })).filter((x) => x.nodes.length);

  const items: GridItem[] = [];
  const spans: Array<{ label: string; r0: number; r1: number }> = [];
  const colX = (i: number) => BAND.gutter + (i + 0.5) * BAND.col;
  const wide = Math.min(cols, Math.max(...sections.map((x) => x.nodes.length), 1));
  let row = 0;
  for (const { s, nodes } of sections) {
    const r0 = row;
    for (let i = 0; i < nodes.length; i += wide) {
      const line = nodes.slice(i, i + wide);
      const h = Math.max(...line.map(nodeHeight));
      const shift = i === 0 ? Math.floor((wide - line.length) / 2) : 0;
      line.forEach((n, j) => items.push({ id: n.id, row, x: colX(j + shift), w: BAND.box, h }));
      row++;
    }
    const inside = s === "inside" ? groups.find((g) => nodes[0]!.parent === g.id)?.name : undefined;
    spans.push({ label: inside ? `Inside ${inside}` : SECTION_LABEL[s], r0, r1: row - 1 });
  }
  const itemById = new Map(items.map((i) => [i.id, i]));

  // Room for a group's border and name around the rows it holds.
  const above: Record<number, number> = { [row]: 12 };
  const below: Record<number, number> = { 0: 12 };
  const frames = groups.map((g) => {
    const rows = items.filter((i) => graph.nodes.find((n) => n.id === i.id)?.parent === g.id).map((i) => i.row);
    const r0 = Math.min(...rows);
    const r1 = Math.max(...rows);
    below[r0] = Math.max(below[r0] ?? 0, 44);
    above[r1 + 1] = Math.max(above[r1 + 1] ?? 0, 18);
    return { g, r0, r1 };
  });

  // Lines of one kind that share a busy box run together as one trunk.
  const load = new Map<string, number>();
  const key = (id: string, e: ArchEdge, out: boolean) => `${id}|${family(e.kind)}|${out ? "out" : "in"}`;
  // A group can be an endpoint (a call to the container itself): it is drawn at the group's first row.
  const anchor = (id: string): string | null => (itemById.has(id) ? id : null);
  const drawn = graph.edges.filter((e) => anchor(e.from) && anchor(e.to) && (!only || only(e)));
  for (const e of drawn) for (const k of [key(e.from, e, true), key(e.to, e, false)]) load.set(k, (load.get(k) ?? 0) + 1);
  const port = (id: string, e: ArchEdge, out: boolean) => itemById.get(id)!.x + (family(e.kind) * 2 + (out ? 0 : 1) - 4.5) * 16;
  const lines: GridEdge[] = drawn.map((e) => {
    const a = key(e.from, e, true);
    const b = key(e.to, e, false);
    return { id: e.id, from: e.from, to: e.to, x1: port(e.from, e, true), x2: port(e.to, e, false), bundle: load.get(a)! >= load.get(b)! ? a : b, style: "nearest" };
  });
  const channels = Array.from({ length: wide + 1 }, (_, i) => BAND.gutter + i * BAND.col);
  const grid = routeGrid(items, lines, { channels, above, below, minGap: 34, ...(only ? { fixedGap: 56 } : {}) });

  const width = BAND.gutter + wide * BAND.col + 16;
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  const boxes: Box[] = [
    ...frames.map(({ g, r0, r1 }) => ({ id: g.id, x: BAND.gutter - 12, y: grid.rowY[r0]! - 38, w: width - BAND.gutter + 8, h: grid.rowY[r1]! + grid.rowH[r1]! + 14 - (grid.rowY[r0]! - 38), node: g })),
    ...items.map((i) => ({ id: i.id, x: i.x - i.w / 2, y: grid.rowY[i.row]! + (grid.rowH[i.row]! - i.h) / 2, w: i.w, h: i.h, node: nodeById.get(i.id)! })),
  ];
  // A connection with a group itself ends on the group's border, from the left margin.
  const boxById = new Map(boxes.map((b) => [b.id, b]));
  const routes: Route[] = graph.edges.filter((e) => !only || only(e)).map((edge) => {
    const points = grid.routes.get(edge.id);
    if (points) return { id: edge.id, points, edge };
    const a = boxById.get(edge.from)!;
    const b = boxById.get(edge.to)!;
    const down = a.y < b.y;
    const onA = { x: a.x + 6, y: down ? a.y + a.h : a.y };
    const onB = { x: b.x + 6, y: down ? b.y : b.y + b.h };
    return { id: edge.id, points: groupIds.has(edge.from) || groupIds.has(edge.to) ? aroundLeft(onA, onB, down) : [onA, onB], edge };
  });
  routes.sort((a, b) => (a.id < b.id ? -1 : 1));
  return {
    width,
    height: Math.ceil(grid.height),
    boxes,
    routes,
    bands: spans.map((s) => ({ label: s.label, y: grid.rowY[s.r0]!, h: grid.rowY[s.r1]! + grid.rowH[s.r1]! - grid.rowY[s.r0]! })),
  };
}

function aroundLeft(a: { x: number; y: number }, b: { x: number; y: number }, down: boolean) {
  const x = BAND.gutter - 18;
  const d = down ? 7 : -7;
  return [a, { x: a.x, y: a.y + d }, { x, y: a.y + d }, { x, y: b.y - d }, { x: b.x, y: b.y - d }, b];
}

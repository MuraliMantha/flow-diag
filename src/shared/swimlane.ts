/**
 * Swimlane layout for one business process. Lanes are horizontal bands (the
 * actor who starts it first, other actors, then System, outside parties
 * last); time runs left to right. The happy path (first `next` of every node,
 * first branch of every decision) sits on one straight row; other branches go
 * on rows below it in their lane. Pure and dependency-free.
 */
import { SYSTEM_LANE } from "./model.js";
import type { FlowMap, Process, ProcessNode } from "./schema.js";

export interface Lane {
  id: string;
  name: string;
  kind: string;
  y: number;
  height: number;
  rows: number;
}

export interface LaneNode {
  id: string;
  type: ProcessNode["type"];
  label: string;
  lane: string;
  col: number;
  row: number;
  happy: boolean;
  /** Centre. */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LaneEdge {
  id: string;
  from: string;
  to: string;
  label?: string;
  happy: boolean;
  back: boolean;
  points: Array<{ x: number; y: number }>;
  /** Where to put the branch label, if any. */
  labelAt?: { x: number; y: number };
}

export interface SwimlaneLayout {
  width: number;
  height: number;
  laneHeader: number;
  lanes: Lane[];
  nodes: LaneNode[];
  edges: LaneEdge[];
  /** Node ids along the happy path, in order. */
  happyPath: string[];
}

export const LANE = {
  header: 132,
  pad: 28,
  col: 210,
  row: 104,
  lanePad: 14,
  stepW: 168,
  stepH: 58,
  decisionW: 150,
  decisionH: 82,
  circle: 40,
} as const;

export function nextOf(n: ProcessNode): Array<{ to: string; when?: string }> {
  return (n.next ?? []).map((x) => (typeof x === "string" ? { to: x } : { to: x.to, when: x.when }));
}

function sizeOf(type: ProcessNode["type"]): { w: number; h: number } {
  if (type === "start" || type === "end") return { w: LANE.circle, h: LANE.circle };
  if (type === "decision") return { w: LANE.decisionW, h: LANE.decisionH };
  return { w: LANE.stepW, h: LANE.stepH };
}

/** Follow the first way out of every node from the start, until an end, a failure or a loop. */
export function happyPath(p: Process): string[] {
  const byId = new Map(p.nodes.map((n) => [n.id, n]));
  const start = p.nodes.find((n) => n.type === "start") ?? p.nodes[0];
  const out: string[] = [];
  let at = start;
  while (at && !out.includes(at.id)) {
    out.push(at.id);
    const first = nextOf(at)[0];
    at = first ? byId.get(first.to)! : undefined!;
  }
  return out;
}

/** Lane of each node: its own actor, else the lane of the node that leads to it, else the process actor. */
function laneOfNodes(p: Process): Map<string, string> {
  const lane = new Map<string, string>();
  const byId = new Map(p.nodes.map((n) => [n.id, n]));
  const start = p.nodes.find((n) => n.type === "start") ?? p.nodes[0]!;
  const queue: Array<[string, string]> = [[start.id, start.actor ?? p.actor]];
  while (queue.length) {
    const [id, inherited] = queue.shift()!;
    if (lane.has(id)) continue;
    const n = byId.get(id);
    if (!n) continue;
    const l = n.actor ?? inherited;
    lane.set(id, l);
    for (const x of nextOf(n)) queue.push([x.to, l]);
  }
  for (const n of p.nodes) if (!lane.has(n.id)) lane.set(n.id, n.actor ?? SYSTEM_LANE);
  return lane;
}

export function swimlaneLayout(map: FlowMap, p: Process): SwimlaneLayout {
  const byId = new Map(p.nodes.map((n) => [n.id, n]));
  const laneOf = laneOfNodes(p);
  const actorKind = (id: string) => (id === SYSTEM_LANE ? "system-lane" : map.actors.find((a) => a.id === id)?.kind ?? "person");

  // Lane order: the starting actor, other people/callers, System, outside parties.
  const used = [...new Set([p.actor, ...p.nodes.map((n) => laneOf.get(n.id)!)])];
  const rank = (id: string) => (id === p.actor ? 0 : id === SYSTEM_LANE ? 2 : actorKind(id) === "external" ? 3 : 1);
  const laneIds = used.sort((a, b) => rank(a) - rank(b) || used.indexOf(a) - used.indexOf(b));

  // Columns and rows.
  const happy = happyPath(p);
  const place = new Map<string, { col: number; row: number }>();
  happy.forEach((id, i) => place.set(id, { col: i, row: 0 }));
  const taken = new Set<string>(happy.map((id, i) => `${laneOf.get(id)}|${i}|0`));
  const queue = [...happy];
  while (queue.length) {
    const id = queue.shift()!;
    const from = place.get(id)!;
    for (const x of nextOf(byId.get(id)!)) {
      if (place.has(x.to) || !byId.has(x.to)) continue;
      const lane = laneOf.get(x.to)!;
      const col = from.col + 1;
      let row = from.row > 0 && laneOf.get(id) === lane ? from.row : 1;
      while (taken.has(`${lane}|${col}|${row}`)) row++;
      taken.add(`${lane}|${col}|${row}`);
      place.set(x.to, { col, row });
      queue.push(x.to);
    }
  }
  // Anything not reachable (invalid maps only): park it at the end.
  let spare = Math.max(0, ...[...place.values()].map((v) => v.col)) + 1;
  for (const n of p.nodes) if (!place.has(n.id)) place.set(n.id, { col: spare++, row: 1 });

  const rowsIn = new Map<string, number>();
  for (const n of p.nodes) {
    const l = laneOf.get(n.id)!;
    rowsIn.set(l, Math.max(rowsIn.get(l) ?? 1, place.get(n.id)!.row + 1));
  }
  const lanes: Lane[] = [];
  let y = LANE.pad;
  for (const id of laneIds) {
    const rows = rowsIn.get(id) ?? 1;
    const height = rows * LANE.row + LANE.lanePad;
    const name = id === SYSTEM_LANE ? "System" : map.actors.find((a) => a.id === id)?.name ?? id;
    lanes.push({ id, name, kind: actorKind(id), y, height, rows });
    y += height;
  }
  const laneById = new Map(lanes.map((l) => [l.id, l]));
  const cols = Math.max(...[...place.values()].map((v) => v.col)) + 1;

  const nodes: LaneNode[] = p.nodes.map((n) => {
    const at = place.get(n.id)!;
    const lane = laneById.get(laneOf.get(n.id)!)!;
    const size = sizeOf(n.type);
    return {
      id: n.id,
      type: n.type,
      label: n.label,
      lane: lane.id,
      col: at.col,
      row: at.row,
      happy: happy.includes(n.id),
      x: LANE.header + LANE.pad + at.col * LANE.col + LANE.col / 2,
      y: lane.y + LANE.lanePad / 2 + at.row * LANE.row + LANE.row / 2,
      ...size,
    };
  });
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const bottom = y;

  const edges: LaneEdge[] = [];
  let backLane = 0;
  for (const n of p.nodes) {
    const a = nodeById.get(n.id)!;
    nextOf(n).forEach((x, i) => {
      const b = nodeById.get(x.to);
      if (!b) return;
      const isHappy = a.happy && b.happy && happy.indexOf(b.id) === happy.indexOf(a.id) + 1 && i === 0;
      const back = b.col <= a.col;
      let points: Array<{ x: number; y: number }>;
      let labelAt: { x: number; y: number } | undefined;
      if (back) {
        // Loop back underneath everything.
        const yy = bottom + 14 + 12 * backLane++;
        points = [
          { x: a.x, y: a.y + a.h / 2 },
          { x: a.x, y: yy },
          { x: b.x, y: yy },
          { x: b.x, y: b.y + b.h / 2 },
        ];
        labelAt = { x: a.x + 6, y: a.y + a.h / 2 + 16 };
      } else if (Math.abs(a.y - b.y) < 1) {
        points = [
          { x: a.x + a.w / 2, y: a.y },
          { x: b.x - b.w / 2, y: b.y },
        ];
        labelAt = { x: a.x + a.w / 2 + 6, y: a.y - 8 };
      } else if (n.type === "decision" && i > 0) {
        // A side branch leaves a diamond from its bottom (or top) corner.
        const down = b.y > a.y;
        const sy = a.y + (down ? a.h / 2 : -a.h / 2);
        points = [
          { x: a.x, y: sy },
          { x: a.x, y: b.y },
          { x: b.x - b.w / 2, y: b.y },
        ];
        labelAt = { x: a.x + 6, y: sy + (down ? 16 : -8) };
      } else {
        const mx = a.x + a.w / 2 + (b.x - b.w / 2 - (a.x + a.w / 2)) / 2;
        points = [
          { x: a.x + a.w / 2, y: a.y },
          { x: mx, y: a.y },
          { x: mx, y: b.y },
          { x: b.x - b.w / 2, y: b.y },
        ];
        labelAt = { x: a.x + a.w / 2 + 6, y: a.y - 8 };
      }
      edges.push({
        id: `${a.id}>${b.id}`,
        from: a.id,
        to: b.id,
        ...(x.when ? { label: x.when, labelAt } : {}),
        happy: isHappy,
        back,
        points,
      });
    });
  }

  return {
    width: LANE.header + LANE.pad * 2 + cols * LANE.col,
    height: bottom + LANE.pad + (backLane ? 14 + 12 * backLane : 0),
    laneHeader: LANE.header,
    lanes,
    nodes,
    edges,
    happyPath: happy,
  };
}

/** The path a play-through takes: the happy path, except at decisions where a branch was picked. */
export function playPath(p: Process, picks: Record<string, string>): string[] {
  const byId = new Map(p.nodes.map((n) => [n.id, n]));
  const start = p.nodes.find((n) => n.type === "start") ?? p.nodes[0];
  const out: string[] = [];
  let at = start;
  while (at && !out.includes(at.id)) {
    out.push(at.id);
    const ways = nextOf(at);
    const pick = ways.find((w) => w.to === picks[at!.id]) ?? ways[0];
    at = pick ? byId.get(pick.to)! : undefined!;
  }
  return out;
}

/** Processes whose nodes are implemented by any of the given traces. */
export function processesUsingTrace(map: FlowMap, traceId: string): Process[] {
  return map.processes.filter((p) => p.traces?.includes(traceId) || p.nodes.some((n) => (n.implementedBy ?? []).some((ib) => ib.trace === traceId)));
}

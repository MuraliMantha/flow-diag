/**
 * Layout for one business process ("journey"). Each person or system is a
 * column (whoever starts it first, other people, then System, outside parties
 * last) and time runs top to bottom, so a long journey scrolls like a page.
 * The main path (first `next` of every node, first branch of every decision)
 * uses the first slot of its column; other branches go beside it. Ways that
 * leave the main path can be folded away. Boxes grow with their text: no
 * label is ever cut. Pure and dependency-free.
 */
import { routeGrid, wrapText, type GridEdge, type GridItem } from "./grid-route.js";
import { SYSTEM_LANE } from "./model.js";
import type { FlowMap, Process, ProcessNode } from "./schema.js";

export interface Lane {
  id: string;
  name: string;
  kind: string;
  x: number;
  width: number;
  slots: number;
}

export interface LaneNode {
  id: string;
  type: ProcessNode["type"];
  label: string;
  /** The label wrapped to the box (for exports; the page wraps by itself). */
  lines: string[];
  lane: string;
  /** Position in time, from the top. */
  row: number;
  /** Position inside the lane, from the left. */
  slot: number;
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
  /** The branch label: its lines and the centre of its pill. */
  tag?: { lines: string[]; x: number; y: number; w: number; h: number };
}

/** Ways off the main path, hidden behind the step they leave from. */
export interface Fold {
  from: string;
  /** How many ways it can fail. */
  count: number;
  /** How many other ways leave the main path here and carry on. */
  others: number;
  /** All hidden nodes behind this step. */
  nodes: string[];
  /** Where the "+2 ways this can fail" button goes (its top centre). */
  x: number;
  y: number;
}

export interface SwimlaneLayout {
  width: number;
  height: number;
  headerHeight: number;
  lanes: Lane[];
  nodes: LaneNode[];
  edges: LaneEdge[];
  /** Steps that have ways off the main path, hidden or not. */
  folds: Array<Fold & { open: boolean }>;
  /** Where lines that lead to the same step come together. */
  joins: Array<{ to: string; x: number; y: number }>;
  /** Node ids along the happy path, in order. */
  happyPath: string[];
}

export const LANE = {
  header: 44,
  pad: 14,
  slot: 224,
  box: 192,
  /** 13px text. */
  line: 18,
  chars: 23,
  fold: 24,
  tagLine: 15,
  tagChars: 24,
} as const;

export function nextOf(n: ProcessNode): Array<{ to: string; when?: string }> {
  return (n.next ?? []).map((x) => (typeof x === "string" ? { to: x } : { to: x.to, when: x.when }));
}

function sizeOf(type: ProcessNode["type"], label: string): { w: number; h: number; lines: string[] } {
  // A decision loses width to its pointed ends, the start and end to their round ones.
  const chars = type === "decision" ? LANE.chars - 5 : type === "step" || type === "failure" ? LANE.chars : LANE.chars - 2;
  const lines = wrapText(label, chars);
  return { w: LANE.box, h: Math.max(44, lines.length * LANE.line + (type === "decision" ? 26 : 20)), lines };
}

/** Follow the first way out of every node from the start, until an end, a failure or a loop. */
/**
 * The way the main path takes: the first one that can still reach a good end.
 * Maps often list the refusals first, and the main path must not run into one.
 */
function mainWay(p: Process, n: ProcessNode, been: readonly string[]): { to: string; when?: string } | undefined {
  const ways = nextOf(n);
  if (ways.length < 2) return ways[0];
  const byId = new Map(p.nodes.map((x) => [x.id, x]));
  const good = (from: string): boolean => {
    const seen = new Set<string>(been);
    const queue = [from];
    while (queue.length) {
      const id = queue.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      const x = byId.get(id);
      if (x?.type === "end") return true;
      if (x) queue.push(...nextOf(x).map((w) => w.to));
    }
    return false;
  };
  return ways.find((w) => good(w.to)) ?? ways[0];
}

export function happyPath(p: Process): string[] {
  const byId = new Map(p.nodes.map((n) => [n.id, n]));
  const start = p.nodes.find((n) => n.type === "start") ?? p.nodes[0];
  const out: string[] = [];
  let at = start;
  while (at && !out.includes(at.id)) {
    out.push(at.id);
    const way = mainWay(p, at, out);
    at = way ? byId.get(way.to)! : undefined!;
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

/**
 * Failure paths by the step they leave from: the nodes that are off the happy
 * path and can only ever end in a failure.
 */
export function failurePaths(p: Process): Map<string, string[]> {
  const byId = new Map(p.nodes.map((n) => [n.id, n]));
  const happy = new Set(happyPath(p));
  const fails = (id: string, seen: Set<string>): boolean => {
    if (happy.has(id)) return false;
    if (seen.has(id)) return true;
    seen.add(id);
    const n = byId.get(id);
    if (!n || n.type === "end") return false;
    const ways = nextOf(n);
    return ways.length === 0 ? n.type === "failure" : ways.every((w) => fails(w.to, seen));
  };
  const dead = new Set(p.nodes.filter((n) => fails(n.id, new Set())).map((n) => n.id));
  const out = new Map<string, string[]>();
  for (const n of p.nodes) {
    if (dead.has(n.id)) continue;
    const behind = new Set<string>();
    const queue = nextOf(n).map((w) => w.to).filter((id) => dead.has(id));
    while (queue.length) {
      const id = queue.pop()!;
      if (behind.has(id)) continue;
      behind.add(id);
      queue.push(...nextOf(byId.get(id)!).map((w) => w.to));
    }
    if (behind.size) out.set(n.id, [...behind]);
  }
  return out;
}

/**
 * Side branches by the main step they leave from: steps off the main path that
 * carry on and rejoin it or end well.
 */
export function sidePaths(p: Process): Map<string, string[]> {
  const byId = new Map(p.nodes.map((n) => [n.id, n]));
  const main = happyPath(p);
  const off = new Set([...main, ...[...failurePaths(p).values()].flat()]);
  const out = new Map<string, string[]>();
  for (const from of main) {
    const found = new Set<string>();
    const queue = nextOf(byId.get(from)!).map((w) => w.to);
    while (queue.length) {
      const id = queue.shift()!;
      if (off.has(id) || found.has(id) || !byId.has(id)) continue;
      found.add(id);
      queue.push(...nextOf(byId.get(id)!).map((w) => w.to));
    }
    if (found.size) out.set(from, [...found]);
  }
  return out;
}

/** The steps to unfold so that this one is on the picture. */
export function unfoldFor(p: Process, id: string): string[] {
  const out: string[] = [];
  const folds = [failurePaths(p), sidePaths(p)];
  for (let at: string | undefined = id; at && out.length < p.nodes.length; ) {
    const now: string = at;
    at = folds.flatMap((m) => [...m]).find(([from, nodes]) => nodes.includes(now) && !out.includes(from))?.[0];
    if (at) out.push(at);
  }
  return out;
}

export interface SwimlaneOptions {
  /** Steps whose side branches and failure paths are shown; "all" (the default) folds nothing. */
  open?: "all" | ReadonlySet<string>;
}

export function swimlaneLayout(map: FlowMap, p: Process, options: SwimlaneOptions = {}): SwimlaneLayout {
  const openFolds = options.open ?? "all";
  const byId = new Map(p.nodes.map((n) => [n.id, n]));
  const laneOf = laneOfNodes(p);
  const actorKind = (id: string) => (id === SYSTEM_LANE ? "system-lane" : map.actors.find((a) => a.id === id)?.kind ?? "person");

  const failures = failurePaths(p);
  const isOpen = (from: string) => openFolds === "all" || openFolds.has(from);
  const sides = sidePaths(p);
  const foldable = new Map([...new Set([...failures.keys(), ...sides.keys()])].map((from) => [from, [...(sides.get(from) ?? []), ...(failures.get(from) ?? [])]]));
  const hidden = new Set([...foldable.values()].flat());
  for (const [from, nodes] of foldable) if (isOpen(from)) for (const id of nodes) hidden.delete(id);
  const shown = p.nodes.filter((n) => !hidden.has(n.id));

  // Lane order: the starting actor, other people/callers, System, outside parties.
  const used = [...new Set([p.actor, ...p.nodes.map((n) => laneOf.get(n.id)!)])];
  const rank = (id: string) => (id === p.actor ? 0 : id === SYSTEM_LANE ? 2 : actorKind(id) === "external" ? 3 : 1);
  const visible = new Set([p.actor, ...shown.map((n) => laneOf.get(n.id)!)]);
  const laneIds = used.filter((l) => visible.has(l)).sort((a, b) => rank(a) - rank(b) || used.indexOf(a) - used.indexOf(b));

  // Rows (time) and slots (beside each other inside a lane).
  const happy = happyPath(p);
  const place = new Map<string, { row: number; slot: number }>();
  const taken = new Set<string>();
  const put = (id: string, row: number) => {
    let slot = 0;
    while (taken.has(`${laneOf.get(id)}|${row}|${slot}`)) slot++;
    taken.add(`${laneOf.get(id)}|${row}|${slot}`);
    place.set(id, { row, slot });
  };
  happy.forEach((id, i) => put(id, i));
  const queue = [...happy];
  while (queue.length) {
    const id = queue.shift()!;
    for (const x of nextOf(byId.get(id)!)) {
      if (place.has(x.to) || hidden.has(x.to) || !byId.has(x.to)) continue;
      put(x.to, place.get(id)!.row + 1);
      queue.push(x.to);
    }
  }
  // Anything not reachable (invalid maps only): park it at the end.
  let spare = Math.max(0, ...[...place.values()].map((v) => v.row)) + 1;
  for (const n of shown) if (!place.has(n.id)) put(n.id, spare++);

  const lanes: Lane[] = [];
  let x = 0;
  for (const id of laneIds) {
    const slots = Math.max(1, ...shown.filter((n) => laneOf.get(n.id) === id).map((n) => place.get(n.id)!.slot + 1));
    const width = slots * LANE.slot + LANE.pad * 2;
    lanes.push({ id, name: id === SYSTEM_LANE ? "System" : map.actors.find((a) => a.id === id)?.name ?? id, kind: actorKind(id), x, width, slots });
    x += width;
  }
  const laneById = new Map(lanes.map((l) => [l.id, l]));
  const channels = lanes.flatMap((l) => Array.from({ length: l.slots + 1 }, (_, i) => l.x + LANE.pad + i * LANE.slot));

  const draft = shown.map((n) => {
    const at = place.get(n.id)!;
    const lane = laneById.get(laneOf.get(n.id)!)!;
    return { id: n.id, type: n.type, label: n.label, lane: lane.id, ...at, happy: happy.includes(n.id), x: lane.x + LANE.pad + (at.slot + 0.5) * LANE.slot, ...sizeOf(n.type, n.label) };
  });
  const nodeById = new Map(draft.map((n) => [n.id, n]));

  // Lines. The way that goes straight down leaves from the middle, the others from either side.
  interface Link extends GridEdge {
    label?: string;
    happy: boolean;
    back: boolean;
  }
  const incoming = new Map<string, Set<string>>();
  for (const n of shown) for (const w of nextOf(n)) if (nodeById.has(w.to)) incoming.set(w.to, new Set([...(incoming.get(w.to) ?? []), n.id]));
  const links: Link[] = [];
  for (const n of shown) {
    const a = nodeById.get(n.id)!;
    const ways = nextOf(n).filter((w, i, all) => nodeById.has(w.to) && all.findIndex((o) => o.to === w.to) === i);
    const main = [...ways].sort((p1, p2) => Math.abs(nodeById.get(p1.to)!.x - a.x) - Math.abs(nodeById.get(p2.to)!.x - a.x))[0];
    // Every other way gets its own exit point, in the order of where it goes, so lines leave side by side.
    const exit = new Map<string, number>();
    for (const dir of [-1, 1]) {
      const mine = ways.filter((w) => w !== main && (nodeById.get(w.to)!.x < a.x ? -1 : 1) === dir).sort((p1, p2) => (nodeById.get(p1.to)!.x - nodeById.get(p2.to)!.x) * dir);
      const gap = Math.min(34, (a.w / 2 - 16) / Math.max(1, mine.length));
      mine.forEach((w, i) => exit.set(w.to, dir * gap * (i + 1)));
    }
    for (const w of ways) {
      const b = nodeById.get(w.to)!;
      const side = exit.get(w.to) ?? 0;
      const labels = nextOf(n).filter((o) => o.to === w.to && o.when).map((o) => o.when!);
      links.push({
        id: `${a.id}>${b.id}`,
        from: a.id,
        to: b.id,
        x1: a.x + side,
        x2: b.x,
        bundle: (incoming.get(b.id)?.size ?? 0) > 1 ? `to:${b.id}` : `${a.id}>${b.id}`,
        style: "down",
        ...(labels.length ? { label: labels.join(" or ") } : {}),
        happy: a.happy && b.happy && happy.indexOf(b.id) === happy.indexOf(a.id) + 1,
        back: b.row <= a.row,
      });
    }
  }

  // A label below a step makes room for the "+2 other ways" button there.
  const under = (from: string) => (openFolds !== "all" && foldable.has(from) ? LANE.fold + 4 : 0);

  // Branch labels sit just above the box they lead to; when several steps lead there, just below the step they leave.
  const tags = new Map<string, { lines: string[]; w: number; h: number; atSource: boolean }>();
  const above: Record<number, number> = {};
  const below: Record<number, number> = {};
  for (const l of links) {
    if (!l.label) continue;
    const atSource = (incoming.get(l.to)?.size ?? 0) > 1;
    const lines = wrapText(l.label, atSource ? 14 : LANE.tagChars);
    const tag = { lines, w: Math.max(...lines.map((t) => t.length)) * 6.8 + 16, h: lines.length * LANE.tagLine + 6, atSource };
    tags.set(l.id, tag);
    if (atSource) above[nodeById.get(l.from)!.row + 1] = Math.max(above[nodeById.get(l.from)!.row + 1] ?? 0, tag.h + 8 + under(l.from));
    else below[nodeById.get(l.to)!.row] = Math.max(below[nodeById.get(l.to)!.row] ?? 0, tag.h + 14);
  }
  // Room for the "+2 other ways" button under a step.
  for (const from of foldable.keys()) {
    const n = nodeById.get(from);
    if (n) above[n.row + 1] = Math.max(above[n.row + 1] ?? 0, LANE.fold + 8);
  }

  const items: GridItem[] = draft.map((n) => ({ id: n.id, row: n.row, x: n.x, w: n.w, h: n.h }));
  const grid = routeGrid(items, links, { channels, above, below, minGap: 28 });
  const top = LANE.header + 20;
  const nodes: LaneNode[] = draft.map((n) => ({ ...n, y: top + grid.rowY[n.row]! + grid.rowH[n.row]! / 2 }));
  const placed = new Map(nodes.map((n) => [n.id, n]));

  const edges: LaneEdge[] = links.map((l) => {
    const a = placed.get(l.from)!;
    const b = placed.get(l.to)!;
    const t = tags.get(l.id);
    return {
      id: l.id,
      from: l.from,
      to: l.to,
      ...(l.label ? { label: l.label } : {}),
      happy: l.happy,
      back: l.back,
      points: grid.routes.get(l.id)!.map((q) => ({ x: q.x, y: q.y + top })),
      ...(t
        ? {
            tag: t.atSource
              ? { lines: t.lines, x: l.x1 + (l.x1 < a.x ? -t.w / 2 + 10 : l.x1 > a.x ? t.w / 2 - 10 : 0), y: a.y + a.h / 2 + 6 + under(l.from) + t.h / 2, w: t.w, h: t.h }
              : { lines: t.lines, x: b.x, y: b.y - b.h / 2 - 12 - t.h / 2, w: t.w, h: t.h },
          }
        : {}),
    };
  });

  const folds = [...foldable].flatMap(([from, list]) => {
    const n = placed.get(from);
    // Opened from another step already: nothing is hidden here.
    if (!n || (!isOpen(from) && list.every((id) => !hidden.has(id)))) return [];
    const failing = failures.get(from) ?? [];
    const side = new Set(sides.get(from) ?? []);
    const count = failing.length ? Math.max(1, failing.filter((id) => byId.get(id)!.type === "failure").length) : 0;
    const others = side.size ? new Set(nextOf(byId.get(from)!).map((w) => w.to).filter((id) => side.has(id))).size : 0;
    return [{ from, count, others, nodes: list, x: n.x + n.w / 2, y: n.y + n.h / 2 + 4, open: isOpen(from) }];
  });

  const joins = [...incoming].flatMap(([to, from]) => {
    if (from.size < 2) return [];
    const corners = edges.filter((e) => e.to === to && e.points.length > 2).map((e) => e.points.at(-2)!);
    return corners.length ? [{ to, x: corners[0]!.x, y: Math.max(...corners.map((c) => c.y)) }] : [];
  });

  return { width: x, height: top + grid.height + 24, headerHeight: LANE.header, lanes, nodes, edges, folds, joins, happyPath: happy };
}

/** What the button of a fold says. */
export const foldText = (f: { count: number; others: number }): string => {
  const fails = `${f.count} way${f.count === 1 ? "" : "s"} this can fail`;
  if (!f.others) return `+${fails}`;
  return `+${f.others} other way${f.others === 1 ? "" : "s"}${f.count ? `, ${f.count} can fail` : ""}`;
};

/** The outline of a step: round ends for start, end and wait; pointed sides for a decision. */
export function nodePath(n: Pick<LaneNode, "type" | "x" | "y" | "w" | "h">): string {
  const [l, r, t, b] = [n.x - n.w / 2, n.x + n.w / 2, n.y - n.h / 2, n.y + n.h / 2];
  if (n.type === "decision") return `M ${l} ${n.y} L ${l + 18} ${t} H ${r - 18} L ${r} ${n.y} L ${r - 18} ${b} H ${l + 18} Z`;
  const c = n.type === "start" || n.type === "end" || n.type === "wait" ? Math.min(22, n.h / 2) : 9;
  return `M ${l + c} ${t} H ${r - c} Q ${r} ${t} ${r} ${t + c} V ${b - c} Q ${r} ${b} ${r - c} ${b} H ${l + c} Q ${l} ${b} ${l} ${b - c} V ${t + c} Q ${l} ${t} ${l + c} ${t} Z`;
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
    const pick = ways.find((w) => w.to === picks[at!.id]) ?? mainWay(p, at, out);
    at = pick ? byId.get(pick.to)! : undefined!;
  }
  return out;
}

/** Processes whose nodes are implemented by any of the given traces. */
export function processesUsingTrace(map: FlowMap, traceId: string): Process[] {
  return map.processes.filter((p) => p.traces?.includes(traceId) || p.nodes.some((n) => (n.implementedBy ?? []).some((ib) => ib.trace === traceId)));
}

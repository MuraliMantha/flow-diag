/**
 * Orthogonal line routing for diagrams drawn as rows of boxes (journeys and the
 * architecture view). Boxes sit in rows; lines run sideways only in the gaps
 * between rows, and up or down only in the channels between columns or through
 * empty cells. So a line can never cross a box. Lines with the same `bundle`
 * share a track and read as one trunk. Pure and dependency-free.
 */

export interface GridItem {
  id: string;
  row: number;
  /** Centre. */
  x: number;
  w: number;
  h: number;
}

export interface GridEdge {
  id: string;
  from: string;
  to: string;
  /** Where the line leaves `from` and reaches `to`. */
  x1: number;
  x2: number;
  /** Lines of one bundle may lie on top of each other. */
  bundle: string;
  /**
   * "down": always leave from the bottom and arrive at the top (journeys; a line back up goes round).
   * "nearest": use the side facing the other box (architecture).
   */
  style: "down" | "nearest";
}

export interface GridOptions {
  /** x of the channels between columns. */
  channels: number[];
  /** Extra room in gap g (below row g - 1; gap 0 is above the first row): next to the row above, and next to the row below. */
  above?: Record<number, number>;
  below?: Record<number, number>;
  /** Smallest room for lines in a gap. */
  minGap?: number;
  /** Every gap this tall, whatever runs through it: boxes stay put while the lines shown change. */
  fixedGap?: number;
}

export interface GridResult {
  /** Top of each row. */
  rowY: number[];
  rowH: number[];
  height: number;
  routes: Map<string, Array<{ x: number; y: number }>>;
}

const TRACK = 9;
const LANE = 7;

interface Run {
  gap: number;
  a: number;
  b: number;
  bundle: string;
  track: number;
}

export function routeGrid(items: GridItem[], edges: GridEdge[], opt: GridOptions): GridResult {
  const byId = new Map(items.map((i) => [i.id, i]));
  const rows = items.reduce((n, i) => Math.max(n, i.row + 1), 0);
  const rowH = Array.from({ length: rows }, (_, r) => Math.max(0, ...items.filter((i) => i.row === r).map((i) => i.h)));

  /** Is x clear of boxes in rows r0..r1? */
  const clear = (x: number, r0: number, r1: number) => !items.some((i) => i.row >= r0 && i.row <= r1 && x > i.x - i.w / 2 - 5 && x < i.x + i.w / 2 + 5);

  const taken: Array<{ x: number; r0: number; r1: number; bundle: string }> = [];
  const channel = (x1: number, x2: number, r0: number, r1: number, bundle: string): number => {
    const options = [x1, x2, ...opt.channels.flatMap((c) => [0, LANE, -LANE, LANE * 2, -LANE * 2].map((d) => c + d))];
    let best = opt.channels[0] ?? x1;
    let cost = Infinity;
    for (const x of options) {
      if (!clear(x, r0, r1)) continue;
      const clash = taken.filter((t) => t.bundle !== bundle && t.r0 <= r1 && r0 <= t.r1 && Math.abs(t.x - x) < LANE - 1).length;
      const joins = taken.some((t) => t.bundle === bundle && t.x === x && t.r0 <= r1 && r0 <= t.r1);
      const c = Math.abs(x - x1) + Math.abs(x - x2) + clash * 400 - (joins ? 60 : 0);
      if (c < cost) {
        cost = c;
        best = x;
      }
    }
    taken.push({ x: best, r0, r1, bundle });
    return best;
  };

  const runs: Run[] = [];
  const run = (gap: number, a: number, b: number, bundle: string): Run => {
    const r = { gap, a: Math.min(a, b), b: Math.max(a, b), bundle, track: 0 };
    if (r.b - r.a > 0.5) runs.push(r);
    return r;
  };

  interface Plan {
    edge: GridEdge;
    from: GridItem;
    to: GridItem;
    x1: number;
    x2: number;
    endBottom: boolean;
    flip: boolean;
    first: Run;
    via?: { x: number; second: Run };
  }
  const plans: Plan[] = [];
  // Short lines first: they get the direct ways, long ones go round.
  const order = [...edges].sort((p, q) => {
    const d = (e: GridEdge) => Math.abs((byId.get(e.from)?.row ?? 0) - (byId.get(e.to)?.row ?? 0));
    return d(p) - d(q) || (p.id < q.id ? -1 : 1);
  });
  for (const edge of order) {
    let from = byId.get(edge.from);
    let to = byId.get(edge.to);
    if (!from || !to) continue;
    let { x1, x2 } = edge;
    const flip = edge.style === "nearest" && to.row < from.row;
    if (flip) {
      [from, to] = [to, from];
      [x1, x2] = [x2, x1];
    }
    const endBottom = edge.style === "nearest" && to.row === from.row;
    const out = from.row + 1;
    const into = endBottom ? to.row + 1 : to.row;
    if (out === into) {
      // A tiny sidestep reads as a mistake: go straight when the target is wide enough.
      if (Math.abs(x1 - x2) <= 30 && !endBottom && Math.abs(x1 - to.x) < to.w / 2 - 12) x2 = x1;
      plans.push({ edge, from, to, x1, x2, endBottom, flip, first: run(out, x1, x2, edge.bundle) });
    } else {
      const x = channel(x1, x2, Math.min(out, into), Math.max(out, into) - 1, edge.bundle);
      plans.push({ edge, from, to, x1, x2, endBottom, flip, first: run(out, x1, x, edge.bundle), via: { x, second: run(into, x, x2, edge.bundle) } });
    }
  }

  // Tracks: runs of different bundles that overlap sideways go on different heights.
  const tracks: number[] = Array(rows + 1).fill(0);
  for (let g = 0; g <= rows; g++) {
    const lanes: Run[][] = [];
    const here = runs.filter((r) => r.gap === g).sort((a, b) => a.b - a.a - (b.b - b.a) || a.a - b.a || (a.bundle < b.bundle ? -1 : 1));
    for (const r of here) {
      const free = (l: Run[]) => l.every((o) => (o.bundle === r.bundle ? true : o.b + 6 < r.a || r.b + 6 < o.a));
      let t = lanes.findIndex((l) => l.some((o) => o.bundle === r.bundle) && free(l));
      if (t < 0) t = lanes.findIndex(free);
      if (t < 0) t = lanes.push([]) - 1;
      lanes[t]!.push(r);
      r.track = t;
    }
    tracks[g] = lanes.length;
  }

  const minGap = opt.minGap ?? 26;
  const rowY: number[] = [];
  const trackTop: number[] = [];
  const step: number[] = [];
  let y = 0;
  for (let g = 0; g <= rows; g++) {
    y += opt.above?.[g] ?? 0;
    step[g] = opt.fixedGap ? Math.min(TRACK, (opt.fixedGap - 20) / Math.max(1, (tracks[g] ?? 0) - 1)) : TRACK;
    const inner = opt.fixedGap ? (g === 0 ? 0 : opt.fixedGap) : g === 0 && tracks[0] === 0 ? 0 : g === rows && tracks[g] === 0 ? 0 : Math.max(minGap, 22 + ((tracks[g] ?? 0) - 1) * TRACK);
    trackTop[g] = y + (inner - ((tracks[g] ?? 0) - 1) * step[g]!) / 2;
    y += inner + (opt.below?.[g] ?? 0);
    if (g < rows) {
      rowY[g] = y;
      y += rowH[g]!;
    }
  }

  const routes = new Map<string, Array<{ x: number; y: number }>>();
  for (const p of plans) {
    const mid = (i: GridItem) => rowY[i.row]! + rowH[i.row]! / 2;
    const at = (r: Run) => trackTop[r.gap]! + r.track * step[r.gap]!;
    const pts = [{ x: p.x1, y: mid(p.from) + p.from.h / 2 }];
    const add = (x: number, yy: number) => {
      const last = pts.at(-1)!;
      if (Math.abs(last.x - x) > 0.5 || Math.abs(last.y - yy) > 0.5) pts.push({ x, y: yy });
    };
    if (p.via) {
      add(p.x1, at(p.first));
      add(p.via.x, at(p.first));
      add(p.via.x, at(p.via.second));
      add(p.x2, at(p.via.second));
    } else if (Math.abs(p.x1 - p.x2) > 0.5 || p.endBottom) {
      add(p.x1, at(p.first));
      add(p.x2, at(p.first));
    }
    add(p.x2, mid(p.to) + (p.endBottom ? 1 : -1) * (p.to.h / 2));
    // Drop corners that are not corners.
    const clean = pts.filter((q, i) => {
      const a = pts[i - 1];
      const b = pts[i + 1];
      return !a || !b || !((Math.abs(a.x - q.x) < 0.5 && Math.abs(q.x - b.x) < 0.5) || (Math.abs(a.y - q.y) < 0.5 && Math.abs(q.y - b.y) < 0.5));
    });
    routes.set(p.edge.id, p.flip ? clean.reverse() : clean);
  }
  return { rowY, rowH, height: y, routes };
}

/** Word-wrap into lines of about `chars` characters. Never drops text; a single longer word is split. */
export function wrapText(s: string, chars: number): string[] {
  const out: string[] = [];
  let cur = "";
  for (const w of s.trim().split(/\s+/)) {
    // A long path or code name breaks after / _ . - or at a capital, and only then in the middle.
    const parts = w.length > chars ? w.split(/(?<=[/_.:,-])|(?<=[a-z])(?=[A-Z])/).flatMap((p) => p.match(new RegExp(`.{1,${chars}}`, "gu")) ?? []) : [w];
    parts.forEach((part, i) => {
      const gap = i === 0 && cur ? " " : "";
      if (cur && cur.length + gap.length + part.length > chars) {
        out.push(cur);
        cur = part;
      } else cur += gap + part;
    });
  }
  if (cur) out.push(cur);
  return out.length ? out : [""];
}

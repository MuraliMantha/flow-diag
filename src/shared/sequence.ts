/**
 * Sequence-diagram layout for one technical trace. Columns are the trace's
 * participants (actors, containers, modules) in order of first appearance,
 * callers on the left and third parties on the right, outside the system
 * boundary. Rows go down in time. Pure and dependency-free, shared by the
 * viewer and the tests.
 */
import { wrapText } from "./grid-route.js";
import type { FlowMap, Trace } from "./schema.js";

export interface Participant {
  id: string;
  name: string;
  sub?: string;
  /** Same fields the architecture view uses for colour and icon. */
  type: "actor" | "container" | "module" | "unknown";
  kind: string;
  external: boolean;
  x: number;
}

export type SeqRow =
  | { type: "break"; y: number; before: number }
  | {
      type: "step";
      /** 1-based step number. */
      n: number;
      y: number;
      x1: number;
      x2: number;
      self: boolean;
      kind: string;
      async: boolean;
      likely: boolean;
      label: string;
      /** The label wrapped to the room it has. */
      lines: string[];
      condition?: string;
    }
  | { type: "return"; n: number; y: number; x1: number; x2: number; label: string; lines: string[] };

export interface SeqFrame {
  label: string;
  lines: string[];
  y0: number;
  y1: number;
  x0: number;
  x1: number;
  steps: number[];
}

export interface SequenceLayout {
  width: number;
  height: number;
  colWidth: number;
  headerHeight: number;
  participants: Participant[];
  /** The system boundary around the internal columns, if there are external ones. */
  boundary: { x0: number; x1: number } | null;
  rows: SeqRow[];
  frames: SeqFrame[];
  /** Top y of each step's band (for scrolling a step into view), by step number. */
  stepTop: Record<number, number>;
}

export const SEQ = {
  pad: 24,
  header: 64,
  /** Narrowest column when the diagram has to fit the screen. */
  tightCol: 148,
  minCol: 170,
  maxCol: 240,
  stepRow: 56,
  selfRow: 76,
  returnRow: 38,
  line: 15,
  breakRow: 34,
} as const;

function describe(map: FlowMap, id: string): Omit<Participant, "x"> {
  const a = map.actors.find((x) => x.id === id);
  if (a) return { id, name: a.name, sub: a.kind === "person" ? "person" : a.kind === "system" ? "schedule" : "external caller", type: "actor", kind: a.kind, external: a.kind === "external" };
  const c = map.containers.find((x) => x.id === id);
  if (c) {
    const external = c.kind === "external" || c.external === true;
    return { id, name: c.name, sub: c.tech ?? c.kind, type: "container", kind: external ? "external" : c.kind, external };
  }
  const m = map.modules.find((x) => x.id === id);
  if (m) return { id, name: m.name, sub: map.containers.find((c2) => c2.id === m.container)?.name ?? m.container, type: "module", kind: "module", external: false };
  return { id, name: id, type: "unknown", kind: "unknown", external: false };
}

/** Characters that fit in `px`: 13px mono for labels. */
const chars = (px: number, per = 7.9) => Math.max(8, Math.floor(px / per));

/** `room`: the width of the canvas. Columns get narrower to fit it, down to a readable minimum. */
export function sequenceLayout(map: FlowMap, trace: Trace, room = Infinity): SequenceLayout {
  const seen: string[] = [];
  for (const s of trace.steps) for (const id of [s.from, s.to]) if (!seen.includes(id)) seen.push(id);
  const described = seen.map((id) => describe(map, id));
  const callers = described.filter((p) => p.type === "actor" && !p.external);
  const internal = described.filter((p) => p.type !== "actor" && !p.external);
  const outside = described.filter((p) => p.external);
  const ordered = [...callers, ...internal, ...outside];

  const longest = Math.max(...ordered.map((p) => Math.max(p.name.length * 7.4, (p.sub ?? "").length * 6.6)), 0);
  const natural = Math.min(SEQ.maxCol, Math.max(SEQ.minCol, longest + 70));
  const colWidth = Math.floor(Math.min(natural, Math.max(SEQ.tightCol, (room - SEQ.pad * 2) / Math.max(1, ordered.length))));
  const participants: Participant[] = ordered.map((p, i) => ({ ...p, x: SEQ.pad + i * colWidth + colWidth / 2 }));
  const xOf = new Map(participants.map((p) => [p.id, p.x]));

  const rows: SeqRow[] = [];
  const frames: SeqFrame[] = [];
  const stepTop: Record<number, number> = {};
  let y = SEQ.header + 20;
  let open: SeqFrame | null = null;
  let right = 0;
  const closeFrame = () => {
    if (open) {
      open.y1 = y + 4;
      frames.push(open);
      open = null;
    }
  };

  trace.steps.forEach((s, i) => {
    const n = i + 1;
    if (s.condition !== open?.label) {
      closeFrame();
      if (s.condition) {
        y += 8;
        // The label gets the width of all the steps under this condition.
        let x0 = Infinity;
        let x1 = -Infinity;
        for (let j = i; j < trace.steps.length && trace.steps[j]!.condition === s.condition; j++) {
          const at = [xOf.get(trace.steps[j]!.from)!, xOf.get(trace.steps[j]!.to)!];
          x0 = Math.min(x0, ...at);
          x1 = Math.max(x1, ...at);
        }
        const lines = wrapText(`only when ${s.condition}`, chars(x1 - x0 + colWidth - 44, 6.8));
        open = { label: s.condition, lines, y0: y, y1: y, x0: Infinity, x1: -Infinity, steps: [] };
        y += 22 + (lines.length - 1) * SEQ.line;
      }
    }
    stepTop[n] = y;
    if (s.async && i > 0) {
      rows.push({ type: "break", y: y + SEQ.breakRow / 2, before: n });
      y += SEQ.breakRow;
    }
    const x1 = xOf.get(s.from)!;
    const x2 = xOf.get(s.to)!;
    const self = s.from === s.to;
    const lines = wrapText(s.label, chars(self ? colWidth - 62 : Math.abs(x2 - x1) - 44));
    const h = self ? SEQ.selfRow + Math.max(0, lines.length - 2) * SEQ.line : SEQ.stepRow + (lines.length - 1) * SEQ.line;
    if (self) right = Math.max(right, x1 + 48 + Math.max(...lines.map((l) => l.length)) * 7.9 + 8);
    rows.push({
      type: "step",
      n,
      y: self ? y + SEQ.selfRow - 18 : y + h - 18,
      x1,
      x2,
      self,
      kind: s.kind,
      async: s.async,
      likely: s.confidence === "likely",
      label: s.label,
      lines,
      ...(s.condition ? { condition: s.condition } : {}),
    });
    y += h;
    if (open) {
      const f: SeqFrame = open;
      f.steps.push(n);
      f.x0 = Math.min(f.x0, x1, x2) ;
      f.x1 = Math.max(f.x1, x1, x2);
    }
    if (s.returns && !self) {
      const back = wrapText(s.returns, chars(Math.abs(x2 - x1) - 20, 6));
      const extra = (back.length - 1) * SEQ.line;
      rows.push({ type: "return", n, y: y + extra + SEQ.returnRow - 16, x1: x2, x2: x1, label: s.returns, lines: back });
      y += SEQ.returnRow + extra;
    }
  });
  closeFrame();
  for (const f of frames) {
    f.x0 -= colWidth / 2 - 12;
    f.x1 += colWidth / 2 - 12;
  }

  const internalIdx = participants.map((p, i) => (p.external ? -1 : i)).filter((i) => i >= 0);
  const boundary =
    outside.length > 0 && internalIdx.length > 0
      ? { x0: SEQ.pad + internalIdx[0]! * colWidth + 6, x1: SEQ.pad + (internalIdx.at(-1)! + 1) * colWidth - 6 }
      : null;

  return {
    width: Math.ceil(Math.max(SEQ.pad * 2 + participants.length * colWidth, right)),
    height: y + 36,
    colWidth,
    headerHeight: SEQ.header,
    participants,
    boundary,
    rows,
    frames,
    stepTop,
  };
}

/** Business steps a trace step implements: process nodes whose implementedBy names this trace and step. */
export function businessStepsFor(map: FlowMap, traceId: string, step: number): Array<{ process: string; processName: string; node: string; label: string }> {
  const out: Array<{ process: string; processName: string; node: string; label: string }> = [];
  for (const p of map.processes) {
    for (const n of p.nodes) {
      for (const ib of n.implementedBy ?? []) {
        if (ib.trace !== traceId) continue;
        if (!ib.steps || ib.steps.length === 0 || ib.steps.includes(step)) out.push({ process: p.id, processName: p.name, node: n.id, label: n.label });
      }
    }
  }
  return out;
}

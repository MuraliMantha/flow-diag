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
  /** The name wrapped between words, never inside one. */
  lines: string[];
  /** The small line under the name, wrapped. */
  subLines: string[];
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
      /** What it says: the plain sentence when there is one, else the label. Wrapped to the room it has. */
      lines: string[];
      /** The code name, under the plain sentence. */
      code: string[];
      /** Middle of the text (its left edge for an internal step), the baseline of its last line, and its top. */
      tx: number;
      ty: number;
      top: number;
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
  /** Column heads have room for an icon. */
  icons: boolean;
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
  codeLine: 14,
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

function describe(map: FlowMap, id: string): Omit<Participant, "x" | "lines" | "subLines"> {
  const a = map.actors.find((x) => x.id === id);
  if (a) return { id, name: a.name, sub: a.kind === "person" ? "person" : a.kind === "system" ? "schedule" : "external caller", type: "actor", kind: a.kind, external: a.kind === "external" };
  const c = map.containers.find((x) => x.id === id);
  if (c) {
    const external = c.kind === "external" || c.external === true;
    return { id, name: c.name, sub: c.tech?.split(" · ")[0] ?? c.kind, type: "container", kind: external ? "external" : c.kind, external };
  }
  const m = map.modules.find((x) => x.id === id);
  if (m) return { id, name: m.name, sub: map.containers.find((c2) => c2.id === m.container)?.name ?? m.container, type: "module", kind: "module", external: false };
  return { id, name: id, type: "unknown", kind: "unknown", external: false };
}

/** Characters that fit in `px`: 13px mono for labels. */
const chars = (px: number, per = 7.9) => Math.max(8, Math.floor(px / per));

/** Width of a letter in a column name. */
const NAME = 7.6;
/** Widest a step's text gets when its arrow is short. */
const TEXT = 340;

/** `room`: the width of the canvas. Columns get narrower to fit it, down to a readable minimum. */
export function sequenceLayout(map: FlowMap, trace: Trace, room = Infinity): SequenceLayout {
  const seen: string[] = [];
  for (const s of trace.steps) for (const id of [s.from, s.to]) if (!seen.includes(id)) seen.push(id);
  const described = seen.map((id) => describe(map, id));
  const callers = described.filter((p) => p.type === "actor" && !p.external);
  const internal = described.filter((p) => p.type !== "actor" && !p.external);
  const outside = described.filter((p) => p.external);
  const ordered = [...callers, ...internal, ...outside];

  const word = Math.max(1, ...ordered.flatMap((p) => p.name.split(/\s+/).map((w) => w.length)));
  const longest = Math.max(...ordered.map((p) => Math.max(p.name.length * 7.4, (p.sub ?? "").length * 6.6)), 0);
  const natural = Math.min(SEQ.maxCol, Math.max(SEQ.minCol, longest + 70));
  const colWidth = Math.floor(Math.min(Math.max(natural, Math.ceil(word * NAME) + 46), Math.max(SEQ.tightCol, Math.ceil(word * NAME) + 46, (room - SEQ.pad * 2) / Math.max(1, ordered.length))));
  const icons = colWidth >= 200;
  const headRoom = colWidth - 16 - (icons ? 68 : 30);
  const participants: Participant[] = ordered.map((p, i) => ({
    ...p,
    x: SEQ.pad + i * colWidth + colWidth / 2,
    lines: wrapText(p.name, Math.max(word, Math.floor(headRoom / NAME))),
    subLines: p.sub ? wrapText(p.sub, Math.max(8, Math.floor(headRoom / 6.8))) : [],
  }));
  const headerHeight = Math.max(SEQ.header, 12 + 18 + Math.max(0, ...participants.map((p) => p.lines.length * 17 + p.subLines.length * 14)));
  const fullWidth = SEQ.pad * 2 + ordered.length * colWidth;
  const xOf = new Map(participants.map((p) => [p.id, p.x]));

  const rows: SeqRow[] = [];
  const frames: SeqFrame[] = [];
  const stepTop: Record<number, number> = {};
  let y: number = headerHeight + 20;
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
    const span = Math.abs(x2 - x1);
    // Sentences are read as text, code names as code.
    const per = s.plain ? 7 : 7.9;
    const roomFor = self ? Math.max(colWidth - 62, s.plain ? TEXT : 0) : Math.max(span - 44, Math.min(TEXT, fullWidth - SEQ.pad * 2));
    const lines = wrapText(s.plain ?? s.label, chars(roomFor, per));
    const code = s.plain ? wrapText(s.label, chars(roomFor, 6.8)) : [];
    const wide = Math.max(...lines.map((l) => l.length * per), ...code.map((l) => l.length * 6.8));
    const under = code.length * SEQ.codeLine + (code.length ? 2 : 0);
    // Text wider than its arrow goes above the step's number.
    const lift = !self && wide > span - 44 ? 18 : 0;
    const h = self ? SEQ.selfRow + Math.max(0, (lines.length - 2) * SEQ.line + under) : SEQ.stepRow + (lines.length - 1) * SEQ.line + under + lift;
    if (self) right = Math.max(right, x1 + 48 + wide + 8);
    const at = self ? y + SEQ.selfRow - 18 : y + h - 18;
    const mid = (x1 + x2) / 2 + (x2 > x1 ? 12 : -12);
    const ty = self ? at - 20 + (lines.length - 1) * SEQ.line + under : at - 10 - lift;
    rows.push({
      type: "step",
      n,
      y: at,
      x1,
      x2,
      self,
      kind: s.kind,
      async: s.async,
      likely: s.confidence === "likely",
      label: s.label,
      lines,
      code,
      tx: self ? x1 + 48 : lift ? Math.max(SEQ.pad + wide / 2, Math.min(fullWidth - SEQ.pad - wide / 2, (x1 + x2) / 2)) : mid,
      ty,
      top: ty - under - (lines.length - 1) * SEQ.line - 14,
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
    width: Math.ceil(Math.max(fullWidth, right)),
    height: y + 36,
    colWidth,
    headerHeight,
    icons,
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

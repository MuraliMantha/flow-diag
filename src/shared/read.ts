/** A journey as a numbered list: the main path, with "if not…" under the step where it happens. Pure. */
import type { Process, ProcessNode } from "./schema.js";
import { happyPath, nextOf } from "./swimlane.js";

export interface ReadWay {
  when: string;
  /** What happens then, in order. */
  steps: ProcessNode[];
  ends: { how: "stops" } | { how: "ends" } | { how: "joins" | "back"; n: number; label: string } | { how: "asks"; ways: ReadWay[] };
}
export interface ReadStep {
  n: number;
  node: ProcessNode;
  /** At a decision: the answer the main path takes. */
  usually?: string;
  others: ReadWay[];
}

export function readSteps(p: Process): ReadStep[] {
  const byId = new Map(p.nodes.map((n) => [n.id, n]));
  const main = happyPath(p);
  const numbers = new Map(main.map((id, i) => [id, i + 1]));
  /** Side steps are told once, where they first come up. */
  const told = new Map<string, number>();

  const follow = (from: number, to: string, when: string, seen: ReadonlySet<string>): ReadWay => {
    const steps: ProcessNode[] = [];
    const been = new Set(seen);
    let at = to;
    for (;;) {
      const node = byId.get(at);
      const n = numbers.get(at);
      if (n !== undefined && node) return { when, steps, ends: { how: n > from ? "joins" : "back", n, label: node.label } };
      if (!node || been.has(at)) return { when, steps, ends: { how: "back", n: from, label: byId.get(main[from - 1]!)?.label ?? "" } };
      been.add(at);
      if (!told.has(at)) told.set(at, from);
      steps.push(node);
      if (node.type === "failure") return { when, steps, ends: { how: "stops" } };
      const next = nextOf(node);
      if (!next.length) return { when, steps, ends: { how: "ends" } };
      if (node.type === "decision") return { when, steps, ends: { how: "asks", ways: next.map((w) => follow(from, w.to, w.when ?? "", been)) } };
      at = next[0]!.to;
    }
  };

  return main.map((id, i) => {
    const node = byId.get(id)!;
    const ways = nextOf(node);
    const taken = node.type === "decision" ? ways.find((w) => w.to === main[i + 1]) ?? ways[0] : undefined;
    return {
      n: i + 1,
      node,
      ...(taken?.when ? { usually: taken.when } : {}),
      others: ways.filter((w) => node.type === "decision" && w !== taken).map((w) => follow(i + 1, w.to, w.when ?? "", new Set())),
    };
  });
}

/** Ways a journey can go wrong, for a short "What can go wrong" list: the question, the answer, the result. */
export function failuresAt(p: Process, nodeId: string): string[] {
  const byId = new Map(p.nodes.map((n) => [n.id, n]));
  const node = byId.get(nodeId);
  if (!node) return [];
  const from = node.type === "decision" ? [node] : nextOf(node).flatMap((w) => (byId.get(w.to)?.type === "decision" ? [byId.get(w.to)!] : []));
  return from.flatMap((d) => nextOf(d).flatMap((w) => (byId.get(w.to)?.type === "failure" ? [`${w.when}: ${byId.get(w.to)!.label}`] : [])));
}

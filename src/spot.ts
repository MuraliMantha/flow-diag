import { randomInt } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { FlowMap } from "./shared/schema.js";
import { ensureLocal } from "./store.js";

/**
 * The independent spot check: a few random steps, picked here and not by the
 * agent that wrote them, are read again next to the code. The score is kept on
 * this computer.
 */
export const SPOT_SIZE = 10;

export interface Pick {
  trace: string;
  step: number;
  label: string;
  action: string;
  plain?: string;
  code: string[];
}
export interface SpotResult {
  trace: string;
  step: number;
  correct: boolean;
  note?: string;
}
export interface SpotFile {
  picks?: Pick[];
  last?: { at: string; right: number; of: number; wrong: SpotResult[] };
}

const file = (root: string) => path.join(root, ".flow-diag", "local", "spot-check.json");
export const readSpot = (root: string): Promise<SpotFile> => fs.readFile(file(root), "utf8").then((t) => (JSON.parse(t) as SpotFile) ?? {}, () => ({})).catch(() => ({}));
async function save(root: string, s: SpotFile): Promise<void> {
  await ensureLocal(root);
  await fs.writeFile(file(root), `${JSON.stringify(s, null, 2)}\n`, "utf8");
}

/** Random steps that cite code, from different code paths while there are enough. */
export function pickSteps(map: FlowMap, size = SPOT_SIZE, area?: string, random: (max: number) => number = randomInt): Pick[] {
  const pool = map.traces
    .filter((t) => !area || t.area.toLowerCase() === area.toLowerCase())
    .map((t) => t.steps.flatMap((s, i) => (s.confidence === "verified" && s.code?.length ? [{ trace: t.id, step: i + 1, label: s.label, action: s.action, ...(s.plain ? { plain: s.plain } : {}), code: s.code }] : [])))
    .filter((l) => l.length);
  const out: Pick[] = [];
  while (out.length < size && pool.length) {
    const round = [...pool];
    while (round.length && out.length < size) {
      const [steps] = round.splice(random(round.length), 1);
      out.push(steps!.splice(random(steps!.length), 1)[0]!);
    }
    for (let i = pool.length - 1; i >= 0; i--) if (!pool[i]!.length) pool.splice(i, 1);
  }
  return out;
}

export async function startSpot(root: string, map: FlowMap, area?: string): Promise<Pick[]> {
  const picks = pickSteps(map, SPOT_SIZE, area);
  await save(root, { ...(await readSpot(root)), picks });
  return picks;
}

/** Every picked step needs an answer: leaving one out is not a score. */
export async function finishSpot(root: string, results: SpotResult[]): Promise<{ right: number; of: number; wrong: SpotResult[] }> {
  const { picks } = await readSpot(root);
  if (!picks?.length) throw new Error("No spot check was started. Call spot_check without results first.");
  const key = (x: { trace: string; step: number }) => `${x.trace} step ${x.step}`;
  const given = new Map(results.map((r) => [key(r), r]));
  const missing = picks.filter((p) => !given.has(key(p)));
  const extra = results.filter((r) => !picks.some((p) => key(p) === key(r)));
  if (missing.length || extra.length) throw new Error([missing.length ? `No answer for: ${missing.map(key).join(", ")}.` : "", extra.length ? `Not part of this check: ${extra.map(key).join(", ")}.` : ""].filter(Boolean).join(" "));
  const all = picks.map((p) => given.get(key(p))!);
  const wrong = all.filter((r) => !r.correct);
  const score = { right: all.length - wrong.length, of: all.length, wrong };
  await save(root, { last: { at: new Date().toISOString(), ...score } });
  return score;
}

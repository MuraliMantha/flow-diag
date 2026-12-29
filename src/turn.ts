import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { changesFor } from "./changes.js";
import { impactHeadline } from "./shared/impact.js";
import { ensureLocal, readMap } from "./store.js";

/**
 * The optional note after a turn: one line with the journeys the uncommitted
 * code affects. No AI and no network. Its file in the local folder is the
 * switch, and remembers what was said last, so the same thing is not said twice.
 */
export const TURN_LIMIT_MS = 900;
interface State {
  said?: string;
  /** The last run did not finish in time and stayed silent. */
  slow?: boolean;
}

export const turnFile = (root: string) => path.join(root, ".flow-diag", "local", "turn-note.json");

export async function turnState(root: string): Promise<State | null> {
  try {
    const s = JSON.parse(await fs.readFile(turnFile(root), "utf8")) as State;
    return s && typeof s === "object" ? s : {};
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT" ? null : {};
  }
}

const write = (root: string, s: State) => fs.writeFile(turnFile(root), `${JSON.stringify(s)}\n`, "utf8");

export async function setTurnNote(root: string, on: boolean): Promise<void> {
  if (on) {
    await ensureLocal(root);
    await write(root, {});
  } else await fs.rm(turnFile(root), { force: true });
}

/** The line to show, or nothing. */
export async function turnNote(root: string, limit = TURN_LIMIT_MS): Promise<string | null> {
  const state = await turnState(root);
  if (!state) return null;
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<"late">((r) => (timer = setTimeout(() => r("late"), limit)));
  const work = (async () => {
    const got = await readMap(root);
    if (got.status !== "ok") return null;
    const { impact } = await changesFor(root, got.map);
    return impact.journeys.some((j) => j.reach === "lines") ? impactHeadline(impact) : null;
  })().catch(() => null);
  const line = await Promise.race([work, late]);
  clearTimeout(timer);
  if (line === "late") {
    if (!state.slow) await write(root, { ...state, slow: true });
    return null;
  }
  const said = line ? createHash("sha1").update(line).digest("hex").slice(0, 16) : undefined;
  if (said !== state.said || state.slow) await write(root, said ? { said } : {});
  return line && said !== state.said ? line : null;
}

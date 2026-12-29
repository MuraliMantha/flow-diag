import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

/** One writer at a time, inside this process and across processes. */

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const code = (err: unknown) => (err as NodeJS.ErrnoException).code ?? "";
/** Windows refuses for a moment while a virus scanner, an indexer or another reader has the file. */
const BUSY = new Set(["EPERM", "EBUSY", "EACCES"]);

export async function retryBusy<T>(work: () => Promise<T>, ms = 5000): Promise<T> {
  const end = Date.now() + ms;
  for (let wait = 5; ; wait = Math.min(wait * 2, 200)) {
    try {
      return await work();
    } catch (err) {
      if (!BUSY.has(code(err)) || Date.now() > end) throw err;
      await sleep(wait + Math.random() * wait);
    }
  }
}

const HEARTBEAT_MS = 2000;
/** A lock nobody has touched for this long was left behind by a crash. */
const ABANDONED_MS = 15_000;
const WAIT_MS = 60_000;

const queues = new Map<string, Promise<unknown>>();

export function withLock<T>(file: string, work: () => Promise<T>, opts: { waitMs?: number; abandonedMs?: number } = {}): Promise<T> {
  const key = path.resolve(file);
  const run = (queues.get(key) ?? Promise.resolve()).catch(() => {}).then(() => locked(key, work, opts));
  queues.set(key, run);
  const done = () => queues.get(key) === run && queues.delete(key);
  run.then(done, done);
  return run;
}

async function locked<T>(file: string, work: () => Promise<T>, opts: { waitMs?: number; abandonedMs?: number }): Promise<T> {
  const token = `${process.pid} ${randomUUID()}`;
  const end = Date.now() + (opts.waitMs ?? WAIT_MS);
  await fs.mkdir(path.dirname(file), { recursive: true });
  for (;;) {
    try {
      await fs.writeFile(file, token, { flag: "wx" });
      break;
    } catch (err) {
      if (code(err) !== "EEXIST" && !BUSY.has(code(err))) throw err;
    }
    await clearAbandoned(file, opts.abandonedMs ?? ABANDONED_MS);
    if (Date.now() > end) throw new Error(`Another program has been saving this map for too long. If none is running, delete ${file} and try again.`);
    await sleep(10 + Math.random() * 30);
  }
  const beat = setInterval(() => void fs.utimes(file, new Date(), new Date()).catch(() => {}), HEARTBEAT_MS);
  beat.unref();
  try {
    return await work();
  } finally {
    clearInterval(beat);
    // Only our own lock: after a very long pause someone else may hold it.
    if ((await fs.readFile(file, "utf8").catch(() => "")) === token) await retryBusy(() => fs.rm(file, { force: true })).catch(() => {});
  }
}

async function clearAbandoned(file: string, after: number): Promise<void> {
  const seen = await fs.stat(file).catch(() => null);
  if (!seen || Date.now() - seen.mtimeMs < after) return;
  const owner = await fs.readFile(file, "utf8").catch(() => "");
  // Renaming is atomic, so only one of several waiting programs clears it.
  const aside = `${file}.${randomUUID()}.old`;
  try {
    await fs.rename(file, aside);
  } catch {
    return;
  }
  // Someone else cleared it first and we moved their new lock: give it back.
  if ((await fs.readFile(aside, "utf8").catch(() => "")) !== owner) await fs.link(aside, file).catch(() => {});
  await fs.rm(aside, { force: true }).catch(() => {});
}

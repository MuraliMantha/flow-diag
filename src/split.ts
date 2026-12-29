import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { retryBusy } from "./lock.js";
import { nameErrors } from "./shared/errors.js";
import { SCHEMA_VERSION, validateMap, type FlowMap } from "./shared/schema.js";

/**
 * The map as many small files, for teams: two branches that change different
 * journeys or code paths touch different files, so git merges them by itself.
 *
 *   map.json                    what everything shares: people, parts, areas, modules, links
 *   journeys/<id>.json          one journey
 *   code-paths/<id>.json        one code path, with the proof of when it was last checked
 *   entry-points/<area>.json    the entry points of one business area
 *   checked/<n>.json            the commit the map was last compared with
 *
 * In memory it is the same map as before. The index has its own format number,
 * so an older flow-diag refuses it instead of reading half a map.
 */
export const SPLIT_VERSION = 3;
export const DIRS = { processes: "journeys", traces: "code-paths", inventory: "entry-points", checked: "checked" } as const;
const PART_DIRS = Object.values(DIRS);

export const isSplitIndex = (json: unknown): boolean => !!json && typeof json === "object" && (json as { schemaVersion?: unknown }).schemaVersion === SPLIT_VERSION;

/** Names Windows keeps for devices cannot be file names, whatever the ending. */
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/;
const nameFor = (id: string) => `${RESERVED.test(id) ? "_" : ""}${id}.json`;
/** Areas may be any text: a safe name, made unique when something was lost. */
function areaFile(area: string): string {
  const slug = area.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return nameFor(slug === area && slug ? slug : `${slug || "area"}-${createHash("sha1").update(area).digest("hex").slice(0, 6)}`);
}

const byId = <T extends { id: string }>(l: T[]) => [...l].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
const entryOrder = (e: { area?: string; kind: string; name: string }) => `${e.area ?? ""}\0${e.kind}\0${e.name}`;
const byEntry = (l: FlowMap["inventory"]) => [...l].sort((a, b) => (entryOrder(a) < entryOrder(b) ? -1 : 1));

/** The fixed order: the same map always gives the same files. */
export function inOrder(map: FlowMap): FlowMap {
  const keys = <T>(r: Record<string, T>) => Object.fromEntries(Object.entries(r).sort(([a], [b]) => (a < b ? -1 : 1)));
  const c = map.checked;
  const checked = c && { ...c, commits: keys(c.commits), ...(c.traces ? { traces: keys(c.traces) } : {}), ...(c.prints ? { prints: keys(c.prints) } : {}) };
  return { ...map, processes: byId(map.processes), traces: byId(map.traces), inventory: byEntry(map.inventory), ...(checked ? { checked } : {}) };
}

const text = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;

/** Every file of a split map, by its path inside .flow-diag. */
export function toFiles(input: FlowMap): Map<string, string> {
  const map = inOrder(input);
  // The save date and the program that saved would differ on every branch.
  const { processes, traces, inventory, checked, generatedAt: _g, generator: _w, schemaVersion: _v, ...shared } = map;
  const out = new Map<string, string>();
  out.set("map.json", text({ schemaVersion: SPLIT_VERSION, note: "One file per journey and code path, next to this one. To make one file again: flow-diag join", ...shared }));
  for (const p of processes) out.set(`${DIRS.processes}/${nameFor(p.id)}`, text(p));
  for (const t of traces) {
    const print = checked?.prints?.[t.id];
    const mark = checked?.traces?.[t.id];
    out.set(`${DIRS.traces}/${nameFor(t.id)}`, text({ ...t, ...(print !== undefined ? { checkedPrint: print } : {}), ...(mark !== undefined ? { checkedMark: mark } : {}) }));
  }
  const areas = new Map<string, FlowMap["inventory"]>();
  for (const e of inventory) areas.set(e.area ?? "", [...(areas.get(e.area ?? "") ?? []), e]);
  for (const [area, entries] of areas) out.set(`${DIRS.inventory}/${area ? areaFile(area) : "_no-area.json"}`, text(entries));
  if (checked) {
    const body = JSON.stringify({ at: checked.at, commits: checked.commits });
    // Its name follows its content: two branches write two files, and git keeps both.
    out.set(`${DIRS.checked}/${createHash("sha1").update(body).digest("hex").slice(0, 12)}.json`, `${body}\n`);
  }
  return out;
}

export type Joined = { ok: true; map: FlowMap } | { ok: false; errors: string[] };

/** Put the files together again. `files`: path inside .flow-diag to content. */
export function fromFiles(files: ReadonlyMap<string, string>): Joined {
  const errors: string[] = [];
  const json = (name: string): unknown => {
    const t = files.get(name)!;
    if (/^(<{7}|={7}|>{7})/m.test(t)) {
      errors.push(`${name}: git left a merge conflict in it. Keep one side, or both, then remove the <<<<<<< ======= >>>>>>> lines.`);
      return null;
    }
    try {
      return JSON.parse(t.replace(/^\uFEFF/, "")) as unknown;
    } catch (err) {
      errors.push(`${name}: not valid JSON: ${(err as Error).message}`);
      return null;
    }
  };
  const names = (dir: string) => [...files.keys()].filter((n) => n.startsWith(`${dir}/`) && n.endsWith(".json")).sort();
  if (!files.has("map.json")) return { ok: false, errors: ["map.json is missing"] };
  const { note: _n, schemaVersion: _v, ...shared } = (json("map.json") ?? {}) as Record<string, unknown>;
  const object = (n: string): Record<string, unknown> | null => {
    const v = json(n);
    if (v === null) return null;
    if (typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
    errors.push(`${n}: expected one item`);
    return null;
  };

  const seen = new Map<string, string>();
  const unique = (kind: string, id: unknown, n: string) => {
    const key = `${kind}:${String(id)}`;
    const other = seen.get(key);
    if (other) errors.push(`${n} and ${other} both describe '${String(id)}'. Keep one.`);
    seen.set(key, n);
  };
  const processes = names(DIRS.processes).flatMap((n) => {
    const p = object(n);
    if (p) unique("journey", p.id, n);
    return p ? [p] : [];
  });
  const prints: Record<string, unknown> = {};
  const marks: Record<string, unknown> = {};
  const traces = names(DIRS.traces).flatMap((n) => {
    const t = object(n);
    if (!t) return [];
    unique("code path", t.id, n);
    const { checkedPrint, checkedMark, ...trace } = t;
    if (checkedPrint !== undefined) prints[String(t.id)] = checkedPrint;
    if (checkedMark !== undefined) marks[String(t.id)] = checkedMark;
    return [trace];
  });
  const inventory = names(DIRS.inventory).flatMap((n) => {
    const l = json(n);
    if (l !== null && !Array.isArray(l)) errors.push(`${n}: expected a list of entry points`);
    return Array.isArray(l) ? l : [];
  });
  // After a merge there can be two: the older one is the careful answer.
  const checks = names(DIRS.checked)
    .map((n) => object(n) as { at?: string; commits?: unknown } | null)
    .filter((c): c is { at: string; commits: unknown } => typeof c?.at === "string")
    .sort((a, b) => (a.at < b.at ? -1 : 1));
  if (errors.length) return { ok: false, errors };

  const checked = checks[0] && { at: checks[0].at, commits: checks[0].commits, ...(Object.keys(marks).length ? { traces: marks } : {}), ...(Object.keys(prints).length ? { prints } : {}) };
  const whole = { schemaVersion: SCHEMA_VERSION, ...shared, processes, traces, inventory, ...(checked ? { checked } : {}) };
  const r = validateMap(whole);
  return r.ok ? { ok: true, map: inOrder(r.map) } : { ok: false, errors: nameErrors(whole, r.errors) };
}

/** Path, time and size of every file of a split map. */
async function stamps(dir: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const add = async (name: string) => {
    const s = await fs.stat(path.join(dir, name)).catch(() => null);
    if (s?.isFile()) out.set(name, `${s.mtimeMs}:${s.size}`);
  };
  await Promise.all([
    add("map.json"),
    ...PART_DIRS.map(async (d) => {
      const names = await fs.readdir(path.join(dir, d)).catch(() => [] as string[]);
      await Promise.all(names.filter((n) => n.endsWith(".json")).map((n) => add(`${d}/${n}`)));
    }),
  ]);
  return out;
}
const stampText = (s: Map<string, string>) => [...s].map(([n, v]) => `${n}=${v}`).sort().join("|");

/** One text that changes whenever a file of the map does. */
export async function mapSignature(dir: string): Promise<string> {
  return stampText(await stamps(dir));
}
export async function newestChange(dir: string): Promise<number> {
  return Math.max(0, ...[...(await stamps(dir)).values()].map((v) => Number(v.split(":")[0])));
}

/**
 * A save in progress, complete, in one file. While it exists it is the map:
 * readers never see half a save, and a save cut off by a crash is finished by
 * the next one. It also knows what each file was before, so a leftover is
 * dropped when git or an editor changed the files since.
 */
const pendingFile = (dir: string) => path.join(dir, "local", "saving.json");
interface Pending {
  files: Array<[string, string]>;
  /** What the files that change were before; null when they did not exist. */
  was: Record<string, string | null>;
}
const hash = (t: string) => createHash("sha1").update(t.replace(/\r\n/g, "\n")).digest("hex");
const contentOf = (dir: string, n: string) => retryBusy(() => fs.readFile(path.join(dir, n), "utf8")).catch((e: NodeJS.ErrnoException) => {
  if (e.code === "ENOENT") return null;
  throw e;
});
async function pending(dir: string): Promise<Map<string, string> | null> {
  let p: Pending;
  try {
    p = JSON.parse(await fs.readFile(pendingFile(dir), "utf8")) as Pending;
  } catch {
    return null;
  }
  if (!Array.isArray(p?.files) || !p.was) return null;
  const files = new Map(p.files);
  const ours = await Promise.all(
    Object.entries(p.was).map(async ([n, before]) => {
      const now = await contentOf(dir, n);
      return (now === null ? null : hash(now)) === before || now?.replace(/\r\n/g, "\n") === files.get(n);
    }),
  );
  return ours.every(Boolean) ? files : null;
}

/** All files of the map as they were at one moment. */
export async function readFiles(dir: string): Promise<Map<string, string>> {
  for (let tries = 0; ; tries++) {
    const saving = await pending(dir);
    if (saving) return saving;
    const before = await stamps(dir);
    const files = new Map<string, string>();
    try {
      await Promise.all([...before.keys()].map(async (n) => files.set(n, await retryBusy(() => fs.readFile(path.join(dir, n), "utf8")))));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT" || tries >= 20) throw err;
      continue;
    }
    if ((!(await pending(dir)) && stampText(await stamps(dir)) === stampText(before)) || tries >= 20) return files;
  }
}

type Write = (file: string, content: string) => Promise<void>;

/** Finish a save that was cut off. Only while holding the map's lock. */
export async function finishPending(dir: string, write: Write): Promise<void> {
  if (!(await fs.stat(pendingFile(dir)).catch(() => null))) return;
  const saving = await pending(dir);
  if (saving) await apply(dir, saving, await changesTo(dir, saving), write);
  else await fs.rm(pendingFile(dir), { force: true });
}

/** The files that a save changes, with what they are now. Files that stay the same are left alone, so git and the viewer see only real changes. */
async function changesTo(dir: string, files: Map<string, string>): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  await Promise.all(
    [...new Set([...files.keys(), ...(await stamps(dir)).keys()])].map(async (n) => {
      const now = await contentOf(dir, n);
      if (now?.replace(/\r\n/g, "\n") !== files.get(n)) out.set(n, now === null ? null : hash(now));
    }),
  );
  return out;
}

async function apply(dir: string, files: Map<string, string>, changes: Map<string, string | null>, write: Write): Promise<void> {
  const names = [...changes.keys()];
  for (let i = 0; i < names.length; i += 16)
    await Promise.all(
      names.slice(i, i + 16).map((n) => {
        const content = files.get(n);
        return content === undefined ? retryBusy(() => fs.rm(path.join(dir, n), { force: true })) : write(path.join(dir, n), content);
      }),
    );
  await retryBusy(() => fs.rm(pendingFile(dir), { force: true }));
}

/** Save as many files. Only while holding the map's lock, with the local folder in place. */
export async function writeFiles(dir: string, map: FlowMap, write: Write): Promise<void> {
  const files = toFiles(map);
  const changes = await changesTo(dir, files);
  await write(pendingFile(dir), JSON.stringify({ files: [...files], was: Object.fromEntries(changes) } satisfies Pending));
  await apply(dir, files, changes, write);
}

/** Files of a former split, or somebody's own, that a split would overwrite. */
export async function partsInTheWay(dir: string): Promise<string[]> {
  return [...(await stamps(dir)).keys()].filter((n) => n !== "map.json");
}

/** Take the small files away, after the map was saved as one file again. */
export async function removeParts(dir: string): Promise<void> {
  for (const d of PART_DIRS) {
    for (const n of await fs.readdir(path.join(dir, d)).catch(() => [] as string[])) if (n.endsWith(".json")) await fs.rm(path.join(dir, d, n), { force: true });
    // Only when nothing else is in it.
    await fs.rmdir(path.join(dir, d)).catch(() => {});
  }
}

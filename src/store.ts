import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { retryBusy, withLock } from "./lock.js";
import { finishPending, fromFiles, inOrder, isSplitIndex, mapSignature, newestChange, partsInTheWay, readFiles, removeParts, SPLIT_VERSION, writeFiles } from "./split.js";
import { nameErrors } from "./shared/errors.js";
import { migrateV1, type MigrationReport } from "./shared/migrate.js";
import { SCHEMA_VERSION, validateMap, type FlowMap, type ValidationResult } from "./shared/schema.js";
import { validateMap as validateMapV1 } from "./shared/schema-v1.js";

export const MAP_DIR = ".flow-diag";
export const MAP_FILE = "map.json";

export function mapPath(projectRoot: string): string {
  return path.join(projectRoot, MAP_DIR, MAP_FILE);
}

/** Where flow-diag keeps its own state (the list of known projects). */
export function homeDir(): string {
  return process.env.FLOW_DIAG_HOME || path.join(os.homedir(), ".flow-diag");
}

function registryPath(): string {
  return path.join(homeDir(), "projects.json");
}

/** Normalised absolute path; case-insensitive on Windows and macOS file systems. */
export function normaliseRoot(root: string): string {
  return path.resolve(root);
}

export function projectId(root: string): string {
  const key = process.platform === "linux" ? normaliseRoot(root) : normaliseRoot(root).toLowerCase();
  return createHash("sha256").update(key).digest("hex").slice(0, 12);
}

/**
 * Resolve the project the caller means. Order: explicit argument, then the
 * environment the agent host gives us, then the current directory.
 */
export async function resolveProjectRoot(explicit?: string): Promise<string> {
  const candidate =
    explicit?.trim() ||
    process.env.FLOW_DIAG_PROJECT_DIR?.trim() ||
    process.env.CLAUDE_PROJECT_DIR?.trim() ||
    process.cwd();
  if (!path.isAbsolute(candidate)) {
    throw new Error(`Project directory must be an absolute path, got '${candidate}'.`);
  }
  const root = normaliseRoot(candidate);
  let stat;
  try {
    stat = await fs.stat(root);
  } catch {
    throw new Error(`Project directory does not exist: ${root}`);
  }
  if (!stat.isDirectory()) throw new Error(`Project path is not a directory: ${root}`);
  return root;
}

export type ReadResult =
  | { status: "missing"; file: string }
  | { status: "invalid"; file: string; errors: string[] }
  | {
      status: "ok";
      file: string;
      map: FlowMap;
      modifiedAt: string;
      /** Set when the file is in an older format and was upgraded in memory. */
      migrated?: MigrationReport;
      /** The map is stored as one file per journey and code path. */
      split?: boolean;
    };

/**
 * Parse a map in any supported format. v1 maps are validated with the v1
 * rules and upgraded to v2 in memory; the file is only rewritten when a tool
 * saves.
 */
export function parseMap(
  json: unknown,
): { ok: true; map: FlowMap; migrated?: MigrationReport } | { ok: false; errors: string[] } {
  const version = json && typeof json === "object" ? (json as { schemaVersion?: unknown }).schemaVersion : undefined;
  if (version === 1) {
    const v1 = validateMapV1(json);
    if (!v1.ok) return { ok: false, errors: v1.errors.map((e) => `(format v1) ${e}`) };
    const { map, report } = migrateV1(v1.map);
    const check = validateMap(map);
    if (!check.ok) return { ok: false, errors: check.errors.map((e) => `(after upgrading from v1) ${e}`) };
    return { ok: true, map: check.map, migrated: report };
  }
  if (version === SPLIT_VERSION) return { ok: false, errors: ["this is only the index of a map stored as many files. Run 'flow-diag export --format json' in its project to get the whole map in one file"] };
  if (version !== SCHEMA_VERSION) {
    return { ok: false, errors: [`schemaVersion: expected 1 or ${SCHEMA_VERSION}, got ${JSON.stringify(version)}`] };
  }
  const result = validateMap(json);
  return result.ok ? result : { ok: false, errors: nameErrors(json, result.errors) };
}

/** The map's content without the save stamps, for change detection. */
function contentKey(map: FlowMap): string {
  const { generatedAt: _g, generator: _w, ...rest } = map;
  return JSON.stringify(rest);
}

/** Serialise exactly as stored, so a save → read round trip is byte-stable. */
export function serialiseMap(map: FlowMap): string {
  return `${JSON.stringify(map, null, 2)}\n`;
}

function safeJson(t: string | undefined): unknown {
  try {
    return JSON.parse((t ?? "").replace(/^\uFEFF/, ""));
  } catch {
    return undefined;
  }
}

/** A map file named by the user, stored in either way. */
export async function readMapFile(file: string): Promise<{ ok: true; map: FlowMap; migrated?: MigrationReport; split?: boolean } | { ok: false; errors: string[] }> {
  let json: unknown;
  try {
    json = JSON.parse((await fs.readFile(file, "utf8")).replace(/^\uFEFF/, ""));
  } catch (err) {
    return { ok: false, errors: [`cannot read ${file}: ${(err as Error).message}`] };
  }
  if (!isSplitIndex(json)) return parseMap(json);
  const joined = fromFiles(await readFiles(path.dirname(file)));
  return joined.ok ? { ...joined, split: true } : joined;
}

/** Changes whenever the stored map does; empty when there is none. */
export const mapStamp = (projectRoot: string): Promise<string> => mapSignature(path.join(projectRoot, MAP_DIR));

export async function readMap(projectRoot: string): Promise<ReadResult> {
  const file = mapPath(projectRoot);
  let text: string;
  let modifiedAt: string;
  try {
    const [content, stat] = await retryBusy(() => Promise.all([fs.readFile(file, "utf8"), fs.stat(file)]));
    text = content;
    modifiedAt = stat.mtime.toISOString();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { status: "missing", file };
    throw err;
  }
  let json: unknown;
  try {
    json = JSON.parse(text.replace(/^﻿/, ""));
  } catch (err) {
    return { status: "invalid", file, errors: [`map.json is not valid JSON: ${(err as Error).message}`] };
  }
  if (isSplitIndex(json)) {
    const dir = path.dirname(file);
    const files = await readFiles(dir);
    // Joined again between the two reads.
    if (!isSplitIndex(safeJson(files.get("map.json")))) return readMap(projectRoot);
    const joined = fromFiles(files);
    if (!joined.ok) return { status: "invalid", file, errors: joined.errors };
    return { status: "ok", file, map: joined.map, modifiedAt: new Date(await newestChange(dir)).toISOString(), split: true };
  }
  const result = parseMap(json);
  if (!result.ok) return { status: "invalid", file, errors: result.errors };
  return { status: "ok", file, map: result.map, modifiedAt, ...(result.migrated ? { migrated: result.migrated } : {}) };
}

/** Write a file so readers never see a half-written version. */
async function writeAtomic(file: string, content: string): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  await fs.writeFile(tmp, content, "utf8");
  try {
    await retryBusy(() => fs.rename(tmp, file));
  } catch (err) {
    await fs.rm(tmp, { force: true });
    throw err;
  }
}

// --- one writer at a time, and a way back ------------------------------------------

/** Files that belong to this computer only: earlier versions of the map. Never committed. */
const localDir = (root: string) => path.join(root, MAP_DIR, "local");
const backupDir = (root: string) => path.join(localDir(root), "backups");
const KEEP = 20;

/** The folder for things that belong to this computer only. */
export async function ensureLocal(root: string): Promise<void> {
  await fs.mkdir(backupDir(root), { recursive: true });
  await fs.writeFile(path.join(localDir(root), ".gitignore"), "*\n", { flag: "wx" }).catch(() => {});
}

/**
 * Everything that reads the map, changes it and saves it goes through here,
 * so two agents never overwrite each other's work.
 */
export async function withMap<T>(projectRoot: string, work: () => Promise<T>): Promise<T> {
  return withLock(path.join(homeDir(), "locks", `${projectId(projectRoot)}.lock`), async () => {
    await finishPending(path.join(projectRoot, MAP_DIR), writeAtomic);
    return work();
  });
}

export interface Backup {
  file: string;
  /** When this version was replaced. */
  at: string;
}

export async function listBackups(projectRoot: string): Promise<Backup[]> {
  const names = await fs.readdir(backupDir(projectRoot)).catch(() => [] as string[]);
  return names
    .filter((n) => /^\d+-[0-9a-f]+\.json\.gz$/.test(n))
    .sort((a, b) => Number(b.split("-")[0]) - Number(a.split("-")[0]))
    .map((n) => ({ file: path.join(backupDir(projectRoot), n), at: new Date(Number(n.split("-")[0])).toISOString() }));
}

/** Keep the version that is about to be replaced: the last 20, and the last one of each of the past 7 days. */
async function backup(projectRoot: string): Promise<void> {
  let text: Buffer | string | null = await fs.readFile(mapPath(projectRoot)).catch(() => null);
  if (!text) return;
  // A backup is always the whole map in one file.
  if (isSplitIndex(safeJson(text.toString("utf8")))) {
    const now = await readMap(projectRoot);
    if (now.status !== "ok") return;
    text = serialiseMap(now.map);
  }
  await ensureLocal(projectRoot);
  await fs.writeFile(path.join(backupDir(projectRoot), `${Date.now()}-${randomUUID().slice(0, 6)}.json.gz`), gzipSync(text, { level: 1 }));
  const days = new Set<string>();
  const old = Date.now() - 7 * 86_400_000;
  for (const [i, b] of (await listBackups(projectRoot)).entries()) {
    const day = b.at.slice(0, 10);
    const keep = i < KEEP || (!days.has(day) && Date.parse(b.at) > old);
    days.add(day);
    if (!keep) await fs.rm(b.file, { force: true }).catch(() => {});
  }
}

/** Put an earlier version back. The current one becomes the newest backup, so this can be undone too. */
export async function restoreBackup(projectRoot: string, from: Backup): Promise<void> {
  await withMap(projectRoot, async () => {
    const text = gunzipSync(await fs.readFile(from.file)).toString("utf8");
    const split = isSplitIndex(safeJson(await fs.readFile(mapPath(projectRoot), "utf8").catch(() => "")));
    const old = split ? parseMap(safeJson(text)) : null;
    if (old && !old.ok) throw new Error(`That version cannot be read: ${old.errors[0]}`);
    await backup(projectRoot);
    if (old?.ok) await writeFiles(path.join(projectRoot, MAP_DIR), old.map, writeAtomic);
    else await writeAtomic(mapPath(projectRoot), text);
  });
}

/** Thrown when the file changed between reading and saving, by something that does not take the lock. */
export class MapChangedError extends Error {
  constructor() {
    super("The map was changed by someone else in the meantime.");
  }
}

/**
 * Validate and save a map. Call it inside `withMap`. Stamps `generatedAt`. Returns the validation
 * result so callers can hand precise errors back to the agent.
 */
export async function writeMap(
  projectRoot: string,
  input: unknown,
  generator?: string,
  /** The map this edit started from. */
  expect?: ReadResult,
): Promise<ValidationResult & { file: string; changed?: boolean }> {
  const file = mapPath(projectRoot);
  const withVersion =
    input && typeof input === "object" && !("schemaVersion" in input)
      ? { schemaVersion: SCHEMA_VERSION, ...(input as object) }
      : input;
  const result = validateMap(withVersion);
  if (!result.ok) return { ok: false, errors: nameErrors(withVersion, result.errors), file };

  const seen = (r: ReadResult | null) => (r?.status === "ok" ? serialiseMap(r.map) : r?.status);
  const onDisk = expect ? await readMap(projectRoot) : null;
  if (expect && seen(onDisk) !== seen(expect)) throw new MapChangedError();

  // An identical save leaves the file alone, so maps diff cleanly in git.
  const current = onDisk ?? (await readMap(projectRoot).catch(() => null));
  const split = current?.status === "ok" ? !!current.split : isSplitIndex(safeJson(await fs.readFile(file, "utf8").catch(() => "")));
  if (split) result.map = inOrder(result.map);
  if (current?.status === "ok" && !current.migrated && contentKey(current.map) === contentKey(result.map)) {
    return { ok: true, map: current.map, file, changed: false };
  }
  const { generatedAt: _g, generator: _w, ...content } = result.map;
  const map: FlowMap = {
    ...content,
    generatedAt: new Date().toISOString(),
    ...(generator ? { generator } : {}),
  };
  await backup(projectRoot);
  if (split) {
    await ensureLocal(projectRoot);
    await writeFiles(path.dirname(file), map, writeAtomic);
  } else await writeAtomic(file, serialiseMap(map));
  return { ok: true, map, file, changed: true };
}

/** Store the map as one file per journey and code path, or as one file again. The map itself stays the same. */
export async function storeAs(projectRoot: string, how: "split" | "one", prepare: (map: FlowMap) => Promise<FlowMap> = async (m) => m): Promise<"done" | "already"> {
  return withMap(projectRoot, async () => {
    const now = await readMap(projectRoot);
    if (now.status === "missing") throw new Error(`no map at ${now.file}`);
    if (now.status === "invalid") throw new Error(`the map is invalid, so it is left as it is:\n${now.errors.slice(0, 10).join("\n")}`);
    if (!!now.split === (how === "split")) return "already";
    const dir = path.dirname(now.file);
    if (how === "split") {
      const there = await partsInTheWay(dir);
      if (there.length) throw new Error(`these files are in the way, look at them first: ${there.slice(0, 5).join(", ")}${there.length > 5 ? ` and ${there.length - 5} more` : ""}`);
    }
    await backup(projectRoot);
    await ensureLocal(projectRoot);
    if (how === "split") await writeFiles(dir, await prepare(now.map), writeAtomic);
    else {
      await writeAtomic(now.file, serialiseMap({ ...now.map, generatedAt: new Date().toISOString() }));
      await removeParts(dir);
    }
    return "done";
  });
}

export interface ProjectEntry {
  id: string;
  root: string;
  name: string;
  addedAt: string;
}

export async function listProjects(): Promise<ProjectEntry[]> {
  try {
    const raw = JSON.parse(await retryBusy(() => fs.readFile(registryPath(), "utf8"))) as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (p): p is ProjectEntry =>
        !!p && typeof p === "object" && typeof p.root === "string" && typeof p.name === "string",
    ).map((p) => ({ ...p, id: projectId(p.root) }));
  } catch {
    return [];
  }
}

/** Remember a project so the viewer can list it. Idempotent; updates the name. */
export async function registerProject(root: string, name?: string): Promise<ProjectEntry> {
  const normalised = normaliseRoot(root);
  const id = projectId(normalised);
  const known = (await listProjects()).find((p) => p.id === id);
  if (known && (!name?.trim() || known.name === name.trim())) return known;
  return withLock(path.join(homeDir(), "projects.lock"), async () => {
  const projects = await listProjects();
  const existing = projects.find((p) => p.id === id);
  const entry: ProjectEntry = {
    id,
    root: normalised,
    name: name?.trim() || existing?.name || path.basename(normalised),
    addedAt: existing?.addedAt ?? new Date().toISOString(),
  };
  if (existing && existing.name === entry.name) return existing;
  const next = [...projects.filter((p) => p.id !== id), entry].sort((a, b) => a.name.localeCompare(b.name));
  await writeAtomic(registryPath(), `${JSON.stringify(next, null, 2)}\n`);
  return entry;
  });
}

export async function forgetProject(id: string): Promise<boolean> {
  return withLock(path.join(homeDir(), "projects.lock"), async () => {
  const projects = await listProjects();
  const next = projects.filter((p) => p.id !== id);
  if (next.length === projects.length) return false;
  await writeAtomic(registryPath(), `${JSON.stringify(next, null, 2)}\n`);
  return true;
  });
}

import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { SCHEMA_VERSION, validateMap, type FlowMap, type ValidationResult } from "./shared/schema.js";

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
  | { status: "ok"; file: string; map: FlowMap; modifiedAt: string };

export async function readMap(projectRoot: string): Promise<ReadResult> {
  const file = mapPath(projectRoot);
  let text: string;
  let modifiedAt: string;
  try {
    const [content, stat] = await Promise.all([fs.readFile(file, "utf8"), fs.stat(file)]);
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
  const result = validateMap(json);
  return result.ok
    ? { status: "ok", file, map: result.map, modifiedAt }
    : { status: "invalid", file, errors: result.errors };
}

/** Write a file so readers never see a half-written version. */
async function writeAtomic(file: string, content: string): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, content, "utf8");
  try {
    await fs.rename(tmp, file);
  } catch (err) {
    await fs.rm(tmp, { force: true });
    throw err;
  }
}

/**
 * Validate and save a map. Stamps `generatedAt`. Returns the validation
 * result so callers can hand precise errors back to the agent.
 */
export async function writeMap(
  projectRoot: string,
  input: unknown,
  generator?: string,
): Promise<ValidationResult & { file: string }> {
  const file = mapPath(projectRoot);
  const withVersion =
    input && typeof input === "object" && !("schemaVersion" in input)
      ? { schemaVersion: SCHEMA_VERSION, ...(input as object) }
      : input;
  const result = validateMap(withVersion);
  if (!result.ok) return { ...result, file };
  const map: FlowMap = {
    ...result.map,
    generatedAt: new Date().toISOString(),
    ...(generator ? { generator } : {}),
  };
  await writeAtomic(file, `${JSON.stringify(map, null, 2)}\n`);
  return { ok: true, map, file };
}

export interface ProjectEntry {
  id: string;
  root: string;
  name: string;
  addedAt: string;
}

export async function listProjects(): Promise<ProjectEntry[]> {
  try {
    const raw = JSON.parse(await fs.readFile(registryPath(), "utf8")) as unknown;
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
}

export async function forgetProject(id: string): Promise<boolean> {
  const projects = await listProjects();
  const next = projects.filter((p) => p.id !== id);
  if (next.length === projects.length) return false;
  await writeAtomic(registryPath(), `${JSON.stringify(next, null, 2)}\n`);
  return true;
}

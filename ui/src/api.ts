import { useEffect, useRef, useState } from "react";
import type { Impact } from "../../src/shared/impact";
import type { FlowMap } from "../../src/shared/schema";

export type MapStatus = "ok" | "missing" | "invalid";

export interface ProjectSummary {
  id: string;
  name: string;
  root: string;
  status: MapStatus;
  modifiedAt?: string;
  modules: number;
  flows: number;
}

export type MapResponse =
  | { project: ProjectRef; status: "ok"; file: string; map: FlowMap; modifiedAt: string }
  | { project: ProjectRef; status: "missing"; file: string }
  | { project: ProjectRef; status: "invalid"; file: string; errors: string[] };

export interface ProjectRef {
  id: string;
  root: string;
  name: string;
}

export interface FocusEvent {
  projectId: string;
  flowId?: string;
  moduleId?: string;
  view?: "architecture" | "process" | "trace";
  id?: string;
  level?: number;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...init, headers: { Accept: "application/json", ...init?.headers } });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status})`);
  return body;
}

export const api = {
  projects: () => request<{ projects: ProjectSummary[] }>("/api/projects").then((r) => r.projects),
  /** The map in format v2 (the server upgrades older files when it reads them). */
  map: (id: string) => request<MapResponse>(`/api/map/${encodeURIComponent(id)}`),
  forget: (id: string) => request<{ ok: true }>(`/api/projects/${encodeURIComponent(id)}`, { method: "DELETE" }),
  /** Code references that no longer match the code (checked by the server, cached for a minute). */
  refs: (id: string) => request<RefReport>(`/api/refs/${encodeURIComponent(id)}`),
  /** What changed in the code since the map was checked against it. */
  changes: (id: string) => request<CodeChanges>(`/api/changes/${encodeURIComponent(id)}`),
  /** Outdated links that can be moved with certainty; nothing is saved yet. */
  repairPlan: (id: string) => request<RepairPlan>(`/api/refresh/${encodeURIComponent(id)}`),
  repair: (id: string, plan: RepairPlan) =>
    request<RepairPlan>(`/api/refresh/${encodeURIComponent(id)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ modifiedAt: plan.modifiedAt, count: plan.moves.length }),
    }),
  /** The lines a code link points at. */
  code: (id: string, ref: string) => request<CodePreview>(`/api/code/${encodeURIComponent(id)}?ref=${encodeURIComponent(ref)}`),
  /** The committed map, or null when there is none (no git, never committed). */
  committed: (id: string) =>
    request<{ before: FlowMap | null }>(`/api/compare/${encodeURIComponent(id)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ source: "git", ref: "HEAD", optional: true }),
    }),
  /** An older map to compare with: the committed one, or a file the user picked. */
  compare: (id: string, body: { source: "git"; ref?: string } | { source: "file"; name: string; content: string }) =>
    request<{ label: string; before: FlowMap }>(`/api/compare/${encodeURIComponent(id)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
};

export interface CodeChanges {
  tracked: boolean;
  why?: string;
  since?: string;
  impact: Impact;
}

export interface RepairPlan {
  modifiedAt: string;
  moves: Array<{ where: string; from: string; to: string; why: string }>;
  review: number;
}

export interface CodePreview {
  file: string;
  start: number;
  from: number;
  to: number;
  lines: string[];
  total: number;
}

export interface StaleRef {
  where: string;
  ref: string;
  problem: string;
  suggestion?: string;
}

export interface RefReport {
  checked: number;
  stale: StaleRef[];
  /** No referenced file exists here: the map is being viewed without its code. */
  noSource: boolean;
}

export type LinkState = "connecting" | "live" | "offline";

interface StreamHandlers {
  onProjects: () => void;
  onMap: (projectId: string) => void;
  onFocus: (focus: FocusEvent) => void;
}

/** Live updates from the viewer server. EventSource reconnects by itself. */
export function useEventStream(handlers: StreamHandlers): LinkState {
  const [state, setState] = useState<LinkState>("connecting");
  const ref = useRef(handlers);
  ref.current = handlers;

  useEffect(() => {
    const source = new EventSource("/api/events");
    const parse = <T,>(e: MessageEvent): T | null => {
      try {
        return JSON.parse(e.data as string) as T;
      } catch {
        return null;
      }
    };
    source.addEventListener("hello", () => setState("live"));
    source.addEventListener("projects", () => ref.current.onProjects());
    source.addEventListener("map", (e) => {
      const data = parse<{ projectId: string }>(e as MessageEvent);
      if (data) ref.current.onMap(data.projectId);
    });
    source.addEventListener("focus", (e) => {
      const data = parse<FocusEvent>(e as MessageEvent);
      if (data) ref.current.onFocus(data);
    });
    source.onerror = () => setState(source.readyState === EventSource.CLOSED ? "offline" : "connecting");
    source.onopen = () => setState("live");
    return () => source.close();
  }, []);

  return state;
}

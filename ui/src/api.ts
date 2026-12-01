import { useEffect, useRef, useState } from "react";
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
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...init, headers: { Accept: "application/json", ...init?.headers } });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status})`);
  return body;
}

export const api = {
  projects: () => request<{ projects: ProjectSummary[] }>("/api/projects").then((r) => r.projects),
  map: (id: string) => request<MapResponse>(`/api/map/${encodeURIComponent(id)}`),
  forget: (id: string) => request<{ ok: true }>(`/api/projects/${encodeURIComponent(id)}`, { method: "DELETE" }),
};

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

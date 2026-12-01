import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { layoutModules } from "../../src/shared/layout";
import { api, useEventStream, type FocusEvent, type MapResponse, type ProjectSummary } from "./api";
import { EmptyState, GetStarted } from "./components/EmptyState";
import { LogoMark, NextIcon, PauseIcon, PlayIcon, PrevIcon } from "./components/Icons";
import { Inspector } from "./components/Inspector";
import { MapCanvas } from "./components/MapCanvas";
import { Sidebar } from "./components/Sidebar";
import { isTypingTarget, timeAgo } from "./util";

const STEP_MS = 1800;

interface ViewState {
  flowId: string | null;
  step: number;
  moduleId: string | null;
}

function readUrl(): { projectId: string | null } & ViewState {
  const p = new URLSearchParams(window.location.search);
  const step = Number(p.get("step"));
  return {
    projectId: p.get("project"),
    flowId: p.get("flow"),
    moduleId: p.get("module"),
    step: Number.isInteger(step) && step > 0 ? step - 1 : 0,
  };
}

export function App() {
  const initial = useRef(readUrl());
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [projectsError, setProjectsError] = useState<string | null>(null);
  const [projectId, setProjectId] = useState<string | null>(initial.current.projectId);
  const [mapRes, setMapRes] = useState<MapResponse | null>(null);
  const [mapError, setMapError] = useState<string | null>(null);
  const [view, setView] = useState<ViewState>({
    flowId: initial.current.flowId,
    step: initial.current.step,
    moduleId: initial.current.moduleId,
  });
  const [playing, setPlaying] = useState(false);
  const [query, setQuery] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const searchRef = useRef<HTMLInputElement>(null);
  /** A focus request that arrived before its project's map was loaded. */
  const pendingFocus = useRef<FocusEvent | null>(null);

  // --- data ---------------------------------------------------------------
  const loadProjects = useCallback(async () => {
    try {
      const list = await api.projects();
      setProjects(list);
      setProjectsError(null);
      setProjectId((current) => {
        if (current && list.some((p) => p.id === current)) return current;
        const firstWithMap = list.find((p) => p.status === "ok") ?? list[0];
        return firstWithMap?.id ?? null;
      });
    } catch (err) {
      setProjectsError((err as Error).message);
    }
  }, []);

  const currentProject = useRef(projectId);
  currentProject.current = projectId;

  const loadMap = useCallback(async (id: string) => {
    try {
      const res = await api.map(id);
      // Ignore answers for a project the user has already switched away from.
      if (currentProject.current !== id) return;
      setMapRes(res);
      setMapError(null);
    } catch (err) {
      if (currentProject.current === id) setMapError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  useEffect(() => {
    if (!projectId) return;
    setMapRes((prev) => (prev?.project.id === projectId ? prev : null));
    void loadMap(projectId);
  }, [projectId, loadMap]);

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);

  const link = useEventStream({
    onProjects: () => void loadProjects(),
    onMap: (id) => {
      if (id === projectId) void loadMap(id);
      void loadProjects();
    },
    onFocus: (focus) => {
      pendingFocus.current = focus;
      setProjectId(focus.projectId);
      void loadProjects();
      void loadMap(focus.projectId);
      window.focus();
    },
  });

  const map = mapRes?.status === "ok" ? mapRes.map : null;

  // Apply a pending focus once its map is in.
  useEffect(() => {
    const focus = pendingFocus.current;
    if (!focus || !map || mapRes?.project.id !== focus.projectId) return;
    pendingFocus.current = null;
    const flowExists = focus.flowId && map.flows.some((f) => f.id === focus.flowId);
    const moduleExists = focus.moduleId && map.modules.some((m) => m.id === focus.moduleId);
    setPlaying(false);
    setView({
      flowId: flowExists ? focus.flowId! : null,
      step: 0,
      moduleId: moduleExists ? focus.moduleId! : null,
    });
  }, [map, mapRes]);

  // Drop selections that no longer exist after the map changes.
  useEffect(() => {
    if (!map) return;
    setView((v) => {
      const flow = v.flowId ? map.flows.find((f) => f.id === v.flowId) : null;
      const flowId = flow ? v.flowId : null;
      const step = flow ? Math.min(v.step, flow.steps.length - 1) : 0;
      const moduleId = v.moduleId && map.modules.some((m) => m.id === v.moduleId) ? v.moduleId : null;
      return flowId === v.flowId && step === v.step && moduleId === v.moduleId ? v : { flowId, step, moduleId };
    });
  }, [map]);

  const layout = useMemo(() => (map ? layoutModules(map.modules) : null), [map]);
  const flow = useMemo(() => (map && view.flowId ? map.flows.find((f) => f.id === view.flowId) ?? null : null), [map, view.flowId]);
  const project = projects?.find((p) => p.id === projectId) ?? null;
  const fitKey = map ? `${projectId}:${map.modules.map((m) => `${m.id}/${m.layer}`).join(",")}` : "";

  const inspectedModuleId = view.moduleId ?? flow?.steps[view.step]?.module ?? null;
  const inspectedModule = map?.modules.find((m) => m.id === inspectedModuleId) ?? null;

  // --- URL ----------------------------------------------------------------
  useEffect(() => {
    const p = new URLSearchParams();
    if (projectId) p.set("project", projectId);
    if (view.flowId) {
      p.set("flow", view.flowId);
      if (view.step > 0) p.set("step", String(view.step + 1));
    }
    if (view.moduleId) p.set("module", view.moduleId);
    const next = `${window.location.pathname}${p.size ? `?${p}` : ""}`;
    if (next !== `${window.location.pathname}${window.location.search}`) window.history.replaceState(null, "", next);
  }, [projectId, view]);

  useEffect(() => {
    document.title = map ? `${map.project.name} · flow-diag` : "flow-diag";
  }, [map]);

  // --- navigation -----------------------------------------------------------
  const selectFlow = useCallback((id: string | null, moduleId?: string) => {
    setPlaying(false);
    setView((v) => {
      if (!id) return { flowId: null, step: 0, moduleId: v.moduleId };
      const f = map?.flows.find((x) => x.id === id);
      const at = moduleId && f ? Math.max(0, f.steps.findIndex((s) => s.module === moduleId)) : 0;
      return { flowId: id, step: at, moduleId: null };
    });
  }, [map]);

  const goTo = useCallback(
    (index: number) => {
      if (!flow) return;
      setView((v) => ({ ...v, step: Math.max(0, Math.min(flow.steps.length - 1, index)), moduleId: null }));
    },
    [flow],
  );

  const next = useCallback(() => {
    setPlaying(false);
    if (flow) goTo(view.step + 1);
  }, [flow, goTo, view.step]);
  const prev = useCallback(() => {
    setPlaying(false);
    if (flow) goTo(view.step - 1);
  }, [flow, goTo, view.step]);

  const togglePlay = useCallback(() => {
    if (!flow) return;
    setPlaying((p) => {
      if (!p && view.step >= flow.steps.length - 1) setView((v) => ({ ...v, step: 0, moduleId: null }));
      return !p;
    });
  }, [flow, view.step]);

  useEffect(() => {
    if (!playing || !flow) return;
    if (view.step >= flow.steps.length - 1) {
      setPlaying(false);
      return;
    }
    const t = window.setTimeout(() => setView((v) => ({ ...v, step: v.step + 1, moduleId: null })), STEP_MS);
    return () => window.clearTimeout(t);
  }, [playing, flow, view.step]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target) || e.altKey || e.ctrlKey || e.metaKey) {
        if (e.key === "Escape" && isTypingTarget(e.target)) (e.target as HTMLElement).blur();
        return;
      }
      if (e.key === "ArrowRight") next();
      else if (e.key === "ArrowLeft") prev();
      else if (e.key === " ") {
        if ((e.target as HTMLElement | null)?.tagName === "BUTTON") return;
        togglePlay();
      } else if (e.key === "Escape") setView((v) => ({ ...v, moduleId: null }));
      else if (e.key === "/") searchRef.current?.focus();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [next, prev, togglePlay]);

  const forgetCurrent = async () => {
    if (!projectId) return;
    try {
      await api.forget(projectId);
      setProjectId(null);
      setMapRes(null);
      await loadProjects();
    } catch (err) {
      setMapError((err as Error).message);
    }
  };

  // --- render ---------------------------------------------------------------
  const linkLabel = link === "live" ? "Live" : link === "connecting" ? "Reconnecting" : "Offline";

  let body: ReactNode;
  if (projectsError) {
    body = (
      <EmptyState title="Cannot reach the flow-diag server">
        <p className="body">{projectsError}</p>
        <p className="body">Start it again with <code>npx flow-diag</code> or by asking your agent to open the map.</p>
      </EmptyState>
    );
  } else if (projects === null) {
    body = <div className="loading" aria-busy="true">Loading…</div>;
  } else if (projects.length === 0) {
    body = (
      <EmptyState title="No maps yet">
        <GetStarted />
      </EmptyState>
    );
  } else if (mapError) {
    body = (
      <EmptyState title="Could not load this map">
        <p className="body">{mapError}</p>
      </EmptyState>
    );
  } else if (!mapRes || mapRes.project.id !== projectId) {
    body = <div className="loading" aria-busy="true">Loading map…</div>;
  } else if (mapRes.status === "missing") {
    body = (
      <EmptyState title={`No map for ${mapRes.project.name} yet`}>
        <p className="body">
          Expected at <code>{mapRes.file}</code>. Ask your agent to create it, for example with{" "}
          <code>/flow-diag:map</code> in Claude Code.
        </p>
        <button type="button" className="btn btn-quiet" onClick={forgetCurrent}>
          Remove from list
        </button>
      </EmptyState>
    );
  } else if (mapRes.status === "invalid") {
    body = (
      <EmptyState title="This map has problems">
        <p className="body">
          <code>{mapRes.file}</code> could not be drawn. Ask your agent to fix it; the page updates as soon as it is
          saved.
        </p>
        <ul className="error-list">
          {mapRes.errors.slice(0, 30).map((e) => (
            <li key={e}>
              <code>{e}</code>
            </li>
          ))}
        </ul>
      </EmptyState>
    );
  } else if (map && layout) {
    body = (
      <div className="workspace">
        <Sidebar
          ref={searchRef}
          map={map}
          flowId={view.flowId}
          query={query}
          onQuery={setQuery}
          onSelectFlow={(id) => selectFlow(id)}
        />
        <main className="stage">
          <div className="stage-head">
            <div className="stage-title">
              <h1>{flow ? flow.name : map.project.name}</h1>
              <p className="muted">
                {flow
                  ? flow.summary ?? "Follow the request through the modules."
                  : map.project.description ?? "Pick a journey to follow a request through the modules."}
              </p>
            </div>
            {flow ? (
              <div className="player" role="group" aria-label="Journey controls">
                <button type="button" className="btn" onClick={prev} disabled={view.step === 0} aria-label="Previous step" title="Previous step (←)">
                  <PrevIcon />
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={togglePlay}
                  aria-label={playing ? "Pause" : "Play"}
                  title={playing ? "Pause (Space)" : "Play (Space)"}
                >
                  {playing ? <PauseIcon /> : <PlayIcon />}
                  <span>{playing ? "Pause" : "Play"}</span>
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={next}
                  disabled={view.step >= flow.steps.length - 1}
                  aria-label="Next step"
                  title="Next step (→)"
                >
                  <NextIcon />
                </button>
              </div>
            ) : null}
          </div>
          {flow ? (
            <div className="progress" aria-hidden="true">
              <div className="progress-bar" style={{ width: `${((view.step + 1) / flow.steps.length) * 100}%` }} />
            </div>
          ) : null}
          <MapCanvas
            map={map}
            layout={layout}
            flow={flow}
            step={view.step}
            selectedModuleId={view.moduleId}
            onSelectModule={(id) => setView((v) => ({ ...v, moduleId: v.moduleId === id ? null : id }))}
            fitKey={fitKey}
          />
        </main>
        <Inspector
          map={map}
          root={mapRes.project.root}
          flow={flow}
          step={view.step}
          module={inspectedModule}
          onSelectModule={(id) => setView((v) => ({ ...v, moduleId: id }))}
          onSelectFlow={(id, moduleId) => selectFlow(id, moduleId)}
          onStep={(i) => {
            setPlaying(false);
            goTo(i);
          }}
        />
      </div>
    );
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <LogoMark />
          <span>flow-diag</span>
        </div>
        {projects && projects.length > 0 ? (
          <label className="project-picker">
            <span className="sr-only">Project</span>
            <select value={projectId ?? ""} onChange={(e) => {
              setPlaying(false);
              setView({ flowId: null, step: 0, moduleId: null });
              setProjectId(e.target.value);
            }}>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.status === "missing" ? " (no map)" : p.status === "invalid" ? " (needs fixing)" : ""}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <div className="topbar-spacer" />
        {project?.modifiedAt ? (
          <span className="muted small" title={new Date(project.modifiedAt).toLocaleString()}>
            Updated {timeAgo(project.modifiedAt, now)}
          </span>
        ) : null}
        <span className={`link-state link-${link}`} role="status">
          <span className="link-dot" aria-hidden="true" />
          {linkLabel}
        </span>
      </header>
      {body}
    </div>
  );
}

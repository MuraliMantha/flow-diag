import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { architectureGraph, breadcrumb, traceEdgesL1, viewFor, type ArchLevel } from "../../src/shared/arch";
import { archMarks, diffCounts, diffIsEmpty, diffMaps, formatDiff, withRemoved } from "../../src/shared/diff";
import { inventoryRows, type EntryStatus } from "../../src/shared/inventory";
import type { SearchTarget } from "../../src/shared/search";
import type { FlowMap as MapV2 } from "../../src/shared/schema";
import { businessStepsFor } from "../../src/shared/sequence";
import { playPath, processesUsingTrace } from "../../src/shared/swimlane";
import { api, useEventStream, type FocusEvent, type MapResponse, type ProjectSummary, type RefReport } from "./api";
import { ArchInspector } from "./arch/ArchInspector";
import { ArchitectureView } from "./arch/ArchitectureView";
import { ArchNav } from "./arch/ArchNav";
import { AreaNav } from "./components/AreaNav";
import { EmptyState, GetStarted } from "./components/EmptyState";
import { ExportMenu } from "./components/ExportMenu";
import { InvalidMap } from "./components/InvalidMap";
import { ThemeToggle } from "./components/ThemeToggle";
import { GlobalSearch } from "./components/GlobalSearch";
import { InventoryView } from "./inventory/InventoryView";
import { LogoMark, NextIcon, PauseIcon, PlayIcon, PrevIcon } from "./components/Icons";
import { ProcessInspector } from "./process/ProcessInspector";
import { ProcessView } from "./process/ProcessView";
import { TraceInspector } from "./trace/TraceInspector";
import { TraceView } from "./trace/TraceView";
import { isTypingTarget, timeAgo } from "./util";

const STEP_MS = 1600;

type Tab = "architecture" | "traces" | "processes" | "inventory";

interface InventoryIntent {
  query: string;
  status: EntryStatus | "";
  showStale: boolean;
  /** Changes on every navigation into the tab, so the table starts from this intent. */
  n: number;
}

interface ArchState {
  level: ArchLevel;
  focus?: string;
  /** Selected box (graph node id) or connection. */
  sel: string | null;
  edge: string | null;
  /** A trace drawn on the containers map. */
  trace: string | null;
}

interface TraceState {
  id: string | null;
  /** 1-based. */
  step: number | null;
  /** Steps a business step is implemented by. */
  mark: number[];
}

interface ProcessState {
  id: string | null;
  node: string | null;
  /** Branch picked at each decision. */
  picks: Record<string, string>;
}

const TRIGGER_NAMES: Record<string, string> = {
  "user-action": "User action",
  schedule: "Schedule",
  webhook: "Webhook",
  event: "Event",
  command: "Command",
};

function readUrl(): { projectId: string | null; tab: Tab; arch: ArchState; tr: TraceState; pr: ProcessState; inv: InventoryIntent; pending: FocusEvent | null } {
  const p = new URLSearchParams(window.location.search);
  const view = p.get("view");
  const level = Number(p.get("level"));
  const projectId = p.get("project");
  const id = p.get("id");
  // Links from open_map name an item ("id"); resolve it once the map is in.
  const pending: FocusEvent | null =
    projectId && id && (view === "architecture" || view === "trace" || view === "process")
      ? { projectId, view, id, ...(p.has("level") ? { level } : {}) }
      : null;
  const step = Number(p.get("step"));
  const traceId = p.get("trace") ?? p.get("flow");
  const tab: Tab =
    view === "traces" || view === "trace" || view === "journeys" || (!view && p.has("flow"))
      ? "traces"
      : view === "processes" || view === "process"
        ? "processes"
        : view === "inventory"
          ? "inventory"
          : "architecture";
  return {
    projectId,
    tab,
    arch: {
      level: ([0, 1, 2, 3] as number[]).includes(level) && p.has("level") ? (level as ArchLevel) : 1,
      ...(p.get("focus") ? { focus: p.get("focus")! } : {}),
      sel: p.get("sel"),
      edge: p.get("edge"),
      trace: tab === "architecture" ? traceId : null,
    },
    tr: {
      id: tab === "traces" ? traceId : null,
      step: Number.isInteger(step) && step > 0 ? step : null,
      mark: (p.get("mark") ?? "").split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0),
    },
    pr: { id: p.get("process"), node: p.get("node"), picks: {} },
    inv: { query: p.get("q") ?? "", status: (["covered", "uncovered", "ignored", "stale"].includes(p.get("status") ?? "") ? p.get("status") : "") as EntryStatus | "", showStale: p.get("status") === "stale", n: 0 },
    pending,
  };
}

const byAreaThenName = <T extends { area: string; name: string }>(a: T, b: T) => a.area.localeCompare(b.area) || a.name.localeCompare(b.name);

export function App() {
  const initial = useRef(readUrl());
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [projectsError, setProjectsError] = useState<string | null>(null);
  const [projectId, setProjectId] = useState<string | null>(initial.current.projectId);
  const [mapRes, setMapRes] = useState<MapResponse | null>(null);
  const [mapError, setMapError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>(initial.current.tab);
  const [arch, setArch] = useState<ArchState>(initial.current.arch);
  const [tr, setTr] = useState<TraceState>(initial.current.tr);
  const [pr, setPr] = useState<ProcessState>(initial.current.pr);
  const [prFilter, setPrFilter] = useState<{ actor: string; trigger: string }>({ actor: "", trigger: "" });
  const [playing, setPlaying] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const searchRef = useRef<HTMLInputElement>(null);
  const globalSearchRef = useRef<HTMLInputElement>(null);
  const [inv, setInv] = useState<InventoryIntent>(initial.current.inv);
  const [refs, setRefs] = useState<{ projectId: string; report: RefReport | null; error: string | null } | null>(null);
  const [compare, setCompare] = useState<{ label: string; before: MapV2 } | null>(null);
  const [compareNote, setCompareNote] = useState<string | null>(null);
  const [diffOpen, setDiffOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  /** A focus request that arrived before its project's map was loaded. */
  const pendingFocus = useRef<FocusEvent | null>(initial.current.pending);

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

  const v2: MapV2 | null = mapRes?.status === "ok" ? mapRes.map : null;

  // --- navigation between views --------------------------------------------
  const openTrace = useCallback((id: string, mark: number[] = [], step: number | null = null) => {
    setPlaying(false);
    setTab("traces");
    setTr({ id, step, mark });
  }, []);
  const openProcess = useCallback((id: string, node: string | null = null) => {
    setPlaying(false);
    setTab("processes");
    setPr((p) => ({ id, node, picks: p.id === id ? p.picks : {} }));
  }, []);
  const showTraceOnArchitecture = useCallback((id: string) => {
    setPlaying(false);
    setTab("architecture");
    setArch({ level: 1, sel: null, edge: null, trace: id });
  }, []);

  // Apply a pending focus once its map is in.
  useEffect(() => {
    const focus = pendingFocus.current;
    if (!focus || !v2 || mapRes?.project.id !== focus.projectId) return;
    pendingFocus.current = null;
    setPlaying(false);
    const traceId = focus.view === "trace" ? focus.id : focus.flowId;
    if (traceId && v2.traces.some((t) => t.id === traceId)) return openTrace(traceId);
    if (focus.view === "process" && focus.id && v2.processes.some((p) => p.id === focus.id)) return openProcess(focus.id);
    const at = focus.id ? viewFor(v2, focus.id) : focus.moduleId ? viewFor(v2, focus.moduleId) : null;
    setTab("architecture");
    setArch(
      at
        ? { level: at.level, ...(at.focus ? { focus: at.focus } : {}), sel: at.select, edge: null, trace: null }
        : { level: (focus.level !== undefined && focus.level <= 3 ? focus.level : 1) as ArchLevel, sel: null, edge: null, trace: null },
    );
  }, [v2, mapRes, openTrace, openProcess]);

  // Drop selections that no longer exist after the map changes; open the first item of a list tab.
  useEffect(() => {
    if (!v2) return;
    setTr((t) => {
      const found = t.id ? v2.traces.find((x) => x.id === t.id) : undefined;
      const first = [...v2.traces].sort(byAreaThenName)[0];
      if (!found) return first ? { id: first.id, step: null, mark: [] } : { id: null, step: null, mark: [] };
      const n = found.steps.length;
      const step = t.step && t.step <= n ? t.step : null;
      const mark = t.mark.filter((m) => m <= n);
      return step === t.step && mark.length === t.mark.length ? t : { id: t.id, step, mark };
    });
    setPr((p) => {
      const found = p.id ? v2.processes.find((x) => x.id === p.id) : undefined;
      const first = [...v2.processes].sort(byAreaThenName)[0];
      if (!found) return { id: first?.id ?? null, node: null, picks: {} };
      const node = p.node && found.nodes.some((n) => n.id === p.node) ? p.node : null;
      return node === p.node ? p : { ...p, node };
    });
    setArch((a) => (a.trace && !v2.traces.some((t) => t.id === a.trace) ? { ...a, trace: null } : a));
  }, [v2]);

  // --- architecture -----------------------------------------------------------
  // Compare mode: the diff against an older map, with removed boxes drawn as ghosts.
  const diff = useMemo(() => (v2 && compare ? diffMaps(compare.before, v2) : null), [v2, compare]);
  const archMap = useMemo(() => (v2 && compare && diff ? withRemoved(v2, compare.before, diff) : v2), [v2, compare, diff]);
  const archGraph = useMemo(() => (archMap ? architectureGraph(archMap, arch.level, arch.focus) : null), [archMap, arch.level, arch.focus]);
  const marks = useMemo(() => (diff && archGraph ? archMarks(archGraph.nodes, diff) : null), [diff, archGraph]);
  const startCompare = useCallback(
    async (body: Parameters<typeof api.compare>[1]) => {
      if (!projectId) return;
      setCompareNote("Loading…");
      try {
        const r = await api.compare(projectId, body);
        setCompare({ label: r.label, before: r.before });
        setCompareNote(null);
        setDiffOpen(false);
        setTab("architecture");
      } catch (err) {
        setCompareNote((err as Error).message);
      }
    },
    [projectId],
  );
  const crumbs = useMemo(() => (v2 && archGraph ? breadcrumb(v2, archGraph.level, archGraph.focus) : []), [v2, archGraph]);
  const navigateArch = useCallback((level: ArchLevel, focus?: string, select?: string) => {
    setArch((a) => ({ level, ...(focus ? { focus } : {}), sel: select ?? null, edge: null, trace: level === 1 ? a.trace : null }));
  }, []);
  const traceHighlight = useMemo(() => {
    if (!v2 || !arch.trace || archGraph?.level !== 1) return null;
    const t = v2.traces.find((x) => x.id === arch.trace);
    return t ? { id: t.id, name: t.name, ...traceEdgesL1(v2, t.id) } : null;
  }, [v2, arch.trace, archGraph]);

  // --- stale code references and the inventory ----------------------------------
  const modifiedAt = mapRes?.status === "ok" ? mapRes.modifiedAt : null;
  useEffect(() => {
    if (!projectId || !modifiedAt) return;
    let live = true;
    api
      .refs(projectId)
      .then((report) => live && setRefs({ projectId, report, error: null }))
      .catch((err: Error) => live && setRefs({ projectId, report: null, error: err.message }));
    return () => {
      live = false;
    };
  }, [projectId, modifiedAt]);
  const refsNow = refs && refs.projectId === projectId ? refs : null;
  const staleCount = refsNow?.report && !refsNow.report.noSource ? refsNow.report.stale.length : 0;
  const rows = useMemo(() => {
    if (!v2) return [];
    const stale = new Map((refsNow?.report?.noSource ? [] : refsNow?.report?.stale ?? []).filter((x) => x.where.startsWith("inventory ")).map((x) => [x.ref, x.problem]));
    return inventoryRows(v2, stale);
  }, [v2, refsNow]);
  const openInventory = useCallback((intent: Omit<InventoryIntent, "n">) => {
    setPlaying(false);
    setTab("inventory");
    setInv((i) => ({ ...intent, n: i.n + 1 }));
  }, []);
  const goSearch = useCallback(
    (t: SearchTarget) => {
      if (!v2) return;
      if (t.view === "trace") return openTrace(t.id, [], t.step ?? null);
      if (t.view === "process") return openProcess(t.id, t.node ?? null);
      if (t.view === "inventory") return openInventory({ query: t.query, status: "", showStale: false });
      const at = viewFor(v2, t.id);
      setPlaying(false);
      setTab("architecture");
      if (at) setArch({ level: at.level, ...(at.focus ? { focus: at.focus } : {}), sel: at.select, edge: null, trace: null });
    },
    [v2, openTrace, openProcess, openInventory],
  );
  const openBox = useCallback((id: string) => goSearch({ view: "architecture", id }), [goSearch]);

  // --- traces -----------------------------------------------------------------
  const trace = useMemo(() => (v2 && tr.id ? v2.traces.find((t) => t.id === tr.id) ?? null : null), [v2, tr.id]);
  const stepTo = useCallback(
    (n: number | null) => {
      if (!trace) return;
      setTr((t) => ({ ...t, step: n === null ? null : Math.max(1, Math.min(trace.steps.length, n)) }));
    },
    [trace],
  );
  const openProcessForStep = useCallback(() => {
    if (!v2 || !trace) return;
    const b = tr.step ? businessStepsFor(v2, trace.id, tr.step)[0] : undefined;
    if (b) return openProcess(b.process, b.node);
    const p = processesUsingTrace(v2, trace.id)[0];
    if (p) openProcess(p.id);
  }, [v2, trace, tr.step, openProcess]);

  // --- processes ----------------------------------------------------------------
  const proc = useMemo(() => (v2 && pr.id ? v2.processes.find((p) => p.id === pr.id) ?? null : null), [v2, pr.id]);
  const path = useMemo(() => (proc ? playPath(proc, pr.picks) : []), [proc, pr.picks]);
  const pick = useCallback((decision: string, to: string) => {
    setPlaying(false);
    setPr((p) => ({ ...p, picks: { ...p.picks, [decision]: to }, node: to }));
  }, []);

  // --- player (traces and processes) --------------------------------------------
  const length = tab === "traces" ? trace?.steps.length ?? 0 : tab === "processes" ? path.length : 0;
  const position = tab === "traces" ? (tr.step ? tr.step - 1 : -1) : tab === "processes" ? (pr.node ? path.indexOf(pr.node) : -1) : -1;
  const moveTo = useCallback(
    (i: number) => {
      if (tab === "traces") stepTo(i + 1);
      else if (tab === "processes" && path.length) setPr((p) => ({ ...p, node: path[Math.max(0, Math.min(path.length - 1, i))]! }));
    },
    [tab, stepTo, path],
  );
  const next = useCallback(() => {
    setPlaying(false);
    if (length) moveTo(Math.min(length - 1, position + 1));
  }, [length, position, moveTo]);
  const prev = useCallback(() => {
    setPlaying(false);
    if (length) moveTo(Math.max(0, position - 1));
  }, [length, position, moveTo]);
  const togglePlay = useCallback(() => {
    if (!length) return;
    setPlaying((p) => {
      if (!p && (position < 0 || position >= length - 1)) moveTo(0);
      return !p;
    });
  }, [length, position, moveTo]);

  useEffect(() => {
    if (!playing) return;
    if (!length || position >= length - 1) {
      setPlaying(false);
      return;
    }
    const t = window.setTimeout(() => moveTo(position + 1), STEP_MS);
    return () => window.clearTimeout(t);
  }, [playing, length, position, moveTo]);

  useEffect(() => setPlaying(false), [tab]);

  // --- URL ----------------------------------------------------------------
  useEffect(() => {
    const p = new URLSearchParams();
    if (projectId) p.set("project", projectId);
    if (tab === "architecture") {
      p.set("level", String(archGraph?.level ?? arch.level));
      const f = archGraph ? archGraph.focus : arch.focus;
      if (f) p.set("focus", f);
      if (arch.sel) p.set("sel", arch.sel);
      if (arch.edge) p.set("edge", arch.edge);
      if (traceHighlight) p.set("trace", traceHighlight.id);
    } else if (tab === "traces") {
      p.set("view", "traces");
      if (tr.id) p.set("trace", tr.id);
      if (tr.step) p.set("step", String(tr.step));
      if (tr.mark.length) p.set("mark", tr.mark.join(","));
    } else if (tab === "inventory") {
      p.set("view", "inventory");
    } else {
      p.set("view", "processes");
      if (pr.id) p.set("process", pr.id);
      if (pr.node) p.set("node", pr.node);
    }
    const nextUrl = `${window.location.pathname}${p.size ? `?${p}` : ""}`;
    if (nextUrl !== `${window.location.pathname}${window.location.search}`) window.history.replaceState(null, "", nextUrl);
  }, [projectId, tab, arch, archGraph, traceHighlight, tr, pr]);

  useEffect(() => {
    document.title = v2 ? `${v2.project.name} · flow-diag` : "flow-diag";
  }, [v2]);

  // --- keys -------------------------------------------------------------------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target) || e.altKey || e.ctrlKey || e.metaKey) {
        if (e.key === "Escape" && isTypingTarget(e.target)) (e.target as HTMLElement).blur();
        return;
      }
      if (e.key === "/") {
        (globalSearchRef.current ?? searchRef.current)?.focus();
        e.preventDefault();
        return;
      }
      if (tab === "architecture") {
        if (e.key === "Backspace" && crumbs.length > 1) {
          const up = crumbs[crumbs.length - 2]!;
          navigateArch(up.level, up.focus);
        } else if (e.key === "Escape") setArch((a) => (a.sel || a.edge ? { ...a, sel: null, edge: null } : { ...a, trace: null }));
        else return;
        e.preventDefault();
        return;
      }
      if (e.key === "ArrowRight") next();
      else if (e.key === "ArrowLeft") prev();
      else if (e.key === " ") {
        if ((e.target as HTMLElement | null)?.tagName === "BUTTON") return;
        togglePlay();
      } else if (e.key === "Escape") {
        setPlaying(false);
        if (tab === "traces") setTr((t) => ({ ...t, step: null, mark: t.step ? t.mark : [] }));
        else setPr((p) => ({ ...p, node: null }));
      } else if (tab === "traces" && (e.key === "a" || e.key === "A") && trace) showTraceOnArchitecture(trace.id);
      else if (tab === "traces" && (e.key === "p" || e.key === "P")) openProcessForStep();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [next, prev, togglePlay, tab, crumbs, navigateArch, trace, showTraceOnArchitecture, openProcessForStep]);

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
  const project = projects?.find((p) => p.id === projectId) ?? null;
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
    body = <InvalidMap file={mapRes.file} errors={mapRes.errors} />;
  } else if (tab === "architecture" && v2 && v2.containers.length + v2.actors.length === 0) {
    body = (
      <EmptyState title={`Nothing to draw for ${v2.project.name} yet`}>
        <p className="body">
          The map has no containers yet: the apps, services, databases and outside systems that make up the project. Ask
          your agent to run <code>/flow-diag:map</code> in Claude Code, or "map this project with flow-diag" in other
          clients. This page updates as soon as the map is saved.
        </p>
      </EmptyState>
    );
  } else if (tab === "architecture" && v2 && archGraph) {
    body = (
      <div className="workspace">
        <ArchNav ref={searchRef} map={v2} level={archGraph.level} focus={archGraph.focus} selected={arch.sel} onNavigate={navigateArch} />
        <main className="stage">
          <div className="stage-head">
            <div className="stage-title">
              <h1>{v2.project.name}</h1>
              <p className="muted">{v2.project.description ?? "Architecture: what runs, the business domains inside it, and how the parts talk."}</p>
            </div>
            <div className="stage-actions">
              <CompareMenu active={!!compare} onGit={() => void startCompare({ source: "git", ref: "HEAD" })} onFile={() => fileRef.current?.click()} onStop={() => setCompare(null)} />
              <input
                ref={fileRef}
                type="file"
                accept=".json,application/json"
                hidden
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) void startCompare({ source: "file", name: f.name, content: await f.text() });
                }}
              />
              <ExportMenu map={v2} target={{ view: "architecture", graph: archGraph, title: `${v2.project.name} · ${crumbs.map((c) => c.label).join(" › ")}` }} />
            </div>
          </div>
          {compareNote ? (
            <div className="compare-bar is-note" role="status">
              {compareNote}
              <button type="button" className="icon-btn icon-btn-sm" onClick={() => setCompareNote(null)} aria-label="Dismiss">
                ×
              </button>
            </div>
          ) : null}
          {compare && diff ? (
            <div className="compare-bar" role="status">
              <span>
                Compared with <strong>{compare.label}</strong>:
              </span>
              {diffIsEmpty(diff) ? (
                <span className="muted">no differences</span>
              ) : (
                <>
                  <span className="diff-count is-added">+{diffCounts(diff).added} added</span>
                  <span className="diff-count is-removed">−{diffCounts(diff).removed} removed</span>
                  <span className="diff-count is-changed">~{diffCounts(diff).changed} changed</span>
                  <button type="button" className="link-btn" aria-expanded={diffOpen} onClick={() => setDiffOpen((o) => !o)}>
                    {diffOpen ? "Hide details" : "Details"}
                  </button>
                </>
              )}
              <span className="topbar-spacer" />
              <button type="button" className="btn btn-quiet" onClick={() => setCompare(null)}>
                Stop comparing
              </button>
              {diffOpen ? <pre className="diff-details">{formatDiff(diff)}</pre> : null}
            </div>
          ) : null}
          <ArchitectureView
            map={v2}
            graph={archGraph}
            crumbs={crumbs}
            selected={arch.sel}
            selectedEdge={arch.edge}
            onSelect={(sel) => setArch((a) => ({ ...a, sel, edge: null }))}
            onSelectEdge={(edge) => setArch((a) => ({ ...a, edge, sel: edge ? null : a.sel }))}
            onNavigate={navigateArch}
            fitKey={`${projectId}:${archGraph.level}:${archGraph.focus ?? ""}`}
            traceHighlight={traceHighlight}
            onClearTrace={() => setArch((a) => ({ ...a, trace: null }))}
            onOpenTrace={(id) => openTrace(id)}
            marks={marks}
          />
        </main>
        <ArchInspector
          map={v2}
          root={mapRes.project.root}
          graph={archGraph}
          selected={arch.sel}
          selectedEdge={arch.edge}
          onSelect={(sel) => setArch((a) => ({ ...a, sel, edge: null }))}
          onNavigate={navigateArch}
          onOpenTrace={(id) => openTrace(id)}
          onOpenProcess={(id) => openProcess(id)}
        />
      </div>
    );
  } else if (tab === "traces" && v2) {
    body = (
      <div className="workspace">
        <AreaNav
          ref={searchRef}
          map={v2}
          title="Traces"
          label="Traces"
          entries={v2.traces.map((t) => ({ id: t.id, name: t.name, area: t.area, meta: String(t.steps.length), search: [t.entry?.name, ...t.covers.map((c) => c.name)].join(" ") }))}
          selected={tr.id}
          onSelect={(id) => openTrace(id)}
          placeholder="Filter traces"
          empty={<>No traces yet. Run <code>/flow-diag:map</code> to trace the code.</>}
        />
        <main className="stage">
          {trace ? (
            <>
              <div className="stage-head">
                <div className="stage-title">
                  <h1>{trace.name}</h1>
                  <p className="muted">
                    {trace.entry ? `${trace.entry.kind} · ${trace.entry.name}` : "Technical trace"} · {trace.steps.length} steps
                  </p>
                </div>
                <div className="stage-actions">
                  <Player position={position} length={length} playing={playing} onPrev={prev} onNext={next} onToggle={togglePlay} label="Trace controls" />
                  <ExportMenu map={v2} target={{ view: "trace", trace }} />
                </div>
              </div>
              <Progress position={position} length={length} />
              <TraceView map={v2} trace={trace} step={tr.step} highlight={tr.mark} onStep={(n) => { setPlaying(false); setTr((t) => ({ ...t, step: n })); }} fitKey={`${projectId}:${trace.id}`} />
            </>
          ) : (
            <EmptyState title="No traces yet">
              <p className="body">Traces show how a request moves through the code, step by step. Ask your agent to run <code>/flow-diag:map</code>.</p>
            </EmptyState>
          )}
        </main>
        {trace ? (
          <TraceInspector
            map={v2}
            root={mapRes.project.root}
            trace={trace}
            step={tr.step}
            onStep={(n) => setTr((t) => ({ ...t, step: n }))}
            onShowArchitecture={() => showTraceOnArchitecture(trace.id)}
            onOpenProcess={(id, node) => openProcess(id, node ?? null)}
          />
        ) : null}
      </div>
    );
  } else if (tab === "processes" && v2) {
    const actors = [...new Set(v2.processes.map((p) => p.actor))];
    const triggers = [...new Set(v2.processes.map((p) => p.trigger.kind))];
    body = (
      <div className="workspace">
        <AreaNav
          ref={searchRef}
          map={v2}
          title="Processes"
          label="Business processes"
          entries={v2.processes
            .filter((p) => (!prFilter.actor || p.actor === prFilter.actor) && (!prFilter.trigger || p.trigger.kind === prFilter.trigger))
            .map((p) => ({ id: p.id, name: p.name, area: p.area, search: `${p.trigger.description} ${p.outcome}` }))}
          selected={pr.id}
          onSelect={(id) => openProcess(id)}
          placeholder="Filter processes"
          filters={
            v2.processes.length > 1 ? (
              <div className="nav-filters">
                <label>
                  <span className="sr-only">Started by</span>
                  <select value={prFilter.actor} onChange={(e) => setPrFilter((f) => ({ ...f, actor: e.target.value }))}>
                    <option value="">Anyone</option>
                    {actors.map((a) => (
                      <option key={a} value={a}>
                        {v2.actors.find((x) => x.id === a)?.name ?? a}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span className="sr-only">Trigger</span>
                  <select value={prFilter.trigger} onChange={(e) => setPrFilter((f) => ({ ...f, trigger: e.target.value }))}>
                    <option value="">Any trigger</option>
                    {triggers.map((t) => (
                      <option key={t} value={t}>
                        {TRIGGER_NAMES[t] ?? t}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            ) : null
          }
          empty={prFilter.actor || prFilter.trigger ? <>No process matches these filters.</> : <>No business processes yet. Run <code>/flow-diag:map</code>.</>}
        />
        <main className="stage">
          {proc ? (
            <>
              <div className="stage-head">
                <div className="stage-title">
                  <h1>{proc.name}</h1>
                  <p className="proc-trigger">
                    <span className="proc-pill">{proc.trigger.description}</span>
                    <span aria-hidden="true" className="proc-arrow-text">→</span>
                    <span className="sr-only">leads to</span>
                    <span className="proc-pill proc-pill-outcome">{proc.outcome}</span>
                  </p>
                  {proc.rules?.length ? (
                    <ul className="proc-rules">
                      {proc.rules.slice(0, 3).map((r) => (
                        <li key={r}>{r}</li>
                      ))}
                      {proc.rules.length > 3 ? <li className="muted">and {proc.rules.length - 3} more (see the panel)</li> : null}
                    </ul>
                  ) : null}
                </div>
                <div className="stage-actions">
                  <Player position={position} length={length} playing={playing} onPrev={prev} onNext={next} onToggle={togglePlay} label="Process controls" />
                  <ExportMenu map={v2} target={{ view: "process", process: proc }} />
                </div>
              </div>
              <Progress position={position} length={length} />
              <ProcessView map={v2} process={proc} selected={pr.node} path={path} onSelect={(node) => { setPlaying(false); setPr((p) => ({ ...p, node })); }} fitKey={`${projectId}:${proc.id}`} />
            </>
          ) : (
            <EmptyState title="No business processes yet">
              <p className="body">Processes describe what the business does, in plain words, and link each step to the code. Ask your agent to run <code>/flow-diag:map</code>.</p>
            </EmptyState>
          )}
        </main>
        {proc ? (
          <ProcessInspector
            map={v2}
            process={proc}
            selected={pr.node}
            picks={pr.picks}
            onSelect={(node) => setPr((p) => ({ ...p, node }))}
            onPick={pick}
            onOpenTrace={(id, steps) => openTrace(id, steps)}
          />
        ) : null}
      </div>
    );
  }

  if (tab === "inventory" && v2 && mapRes?.status === "ok" && mapRes.project.id === projectId && !projectsError) {
    body = (
      <div className="workspace workspace-wide">
        <InventoryView
          key={`${projectId}:${inv.n}`}
          map={v2}
          root={mapRes.project.root}
          rows={rows}
          refs={refsNow?.report ?? null}
          refsError={refsNow?.error ?? null}
          initialQuery={inv.query}
          initialStatus={inv.status}
          showStale={inv.showStale}
          onOpenTrace={(id, step) => openTrace(id, step ? [step] : [], step ?? null)}
          onOpenBox={openBox}
        />
      </div>
    );
  }

  const TABS: Array<[Tab, string, number | null]> = v2
    ? [
        ["architecture", "Architecture", null],
        ["processes", "Processes", v2.processes.length],
        ["traces", "Traces", v2.traces.length],
        ["inventory", "Inventory", v2.inventory.length],
      ]
    : [];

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
            <select
              value={projectId ?? ""}
              onChange={(e) => {
                setPlaying(false);
                setTr({ id: null, step: null, mark: [] });
                setPr({ id: null, node: null, picks: {} });
                setArch({ level: 1, sel: null, edge: null, trace: null });
                setCompare(null);
                setCompareNote(null);
                setProjectId(e.target.value);
              }}
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.status === "missing" ? " (no map)" : p.status === "invalid" ? " (needs fixing)" : ""}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {v2 ? (
          <nav className="view-tabs" aria-label="View">
            {TABS.map(([id, name, count]) => (
              <button key={id} type="button" className={`view-tab${tab === id ? " is-active" : ""}`} aria-current={tab === id ? "page" : undefined} onClick={() => setTab(id)}>
                {name}
                {count !== null ? <span className="view-tab-count">{count}</span> : null}
              </button>
            ))}
          </nav>
        ) : null}
        {v2 ? <GlobalSearch ref={globalSearchRef} map={v2} onGo={goSearch} /> : null}
        <div className="topbar-spacer" />
        {v2 && staleCount > 0 ? (
          <button type="button" className="stale-badge" onClick={() => openInventory({ query: "", status: "", showStale: true })} title="Code references that no longer match the code">
            <span aria-hidden="true">⚠</span> {staleCount} stale reference{staleCount === 1 ? "" : "s"}
          </button>
        ) : null}
        {project?.modifiedAt ? (
          <span className="muted small topbar-updated" title={new Date(project.modifiedAt).toLocaleString()}>
            Updated {timeAgo(project.modifiedAt, now)}
          </span>
        ) : null}
        <span className={`link-state link-${link}`} role="status">
          <span className="link-dot" aria-hidden="true" />
          {linkLabel}
        </span>
        <ThemeToggle />
      </header>
      {body}
    </div>
  );
}

function Player({ position, length, playing, onPrev, onNext, onToggle, label }: { position: number; length: number; playing: boolean; onPrev: () => void; onNext: () => void; onToggle: () => void; label: string }) {
  return (
    <div className="player" role="group" aria-label={label}>
      <button type="button" className="btn" onClick={onPrev} disabled={position <= 0} aria-label="Previous step" title="Previous step (←)">
        <PrevIcon />
      </button>
      <button type="button" className="btn btn-primary" onClick={onToggle} aria-label={playing ? "Pause" : "Play"} title={playing ? "Pause (Space)" : "Play (Space)"}>
        {playing ? <PauseIcon /> : <PlayIcon />}
        <span>{playing ? "Pause" : "Play"}</span>
      </button>
      <button type="button" className="btn" onClick={onNext} disabled={position >= length - 1} aria-label="Next step" title="Next step (→)">
        <NextIcon />
      </button>
      <span className="player-pos muted small">{position >= 0 ? `${position + 1} / ${length}` : `${length} steps`}</span>
    </div>
  );
}

function Progress({ position, length }: { position: number; length: number }) {
  return (
    <div className="progress" aria-hidden="true">
      <div className="progress-bar" style={{ width: `${length && position >= 0 ? ((position + 1) / length) * 100 : 0}%` }} />
    </div>
  );
}

function CompareMenu({ active, onGit, onFile, onStop }: { active: boolean; onGit: () => void; onFile: () => void; onStop: () => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, [open]);
  const pick = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };
  return (
    <div className="export" ref={box}>
      <button type="button" className={`btn${active ? " is-on" : ""}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} title="Compare this map with an older one">
        Compare
      </button>
      {open ? (
        <div className="export-menu" role="menu">
          <button type="button" role="menuitem" className="export-item" onClick={pick(onGit)}>
            <span>With the last commit</span>
            <span className="muted small">The map as committed in git (HEAD)</span>
          </button>
          <button type="button" role="menuitem" className="export-item" onClick={pick(onFile)}>
            <span>With a map file…</span>
            <span className="muted small">Any map.json, including 0.x maps</span>
          </button>
          {active ? (
            <button type="button" role="menuitem" className="export-item" onClick={pick(onStop)}>
              <span>Stop comparing</span>
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

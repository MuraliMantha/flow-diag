import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { breadcrumb, traceEdgesL1, viewerGraph, viewFor, type ArchLevel } from "../../src/shared/arch";
import { archMarks, diffCounts, diffIsEmpty, diffMaps, formatDiff, withRemoved } from "../../src/shared/diff";
import { inventoryRows, type EntryStatus } from "../../src/shared/inventory";
import type { SearchTarget } from "../../src/shared/search";
import type { FlowMap as MapV2 } from "../../src/shared/schema";
import { businessStepsFor } from "../../src/shared/sequence";
import { failurePaths, sidePaths, playPath, processesUsingTrace } from "../../src/shared/swimlane";
import { api, type CodeChanges, useEventStream, type FocusEvent, type MapResponse, type ProjectSummary, type RefReport } from "./api";
import { ArchInspector } from "./arch/ArchInspector";
import { ArchitectureView, Crumbs } from "./arch/ArchitectureView";
import { ArchNav } from "./arch/ArchNav";
import { AreaNav } from "./components/AreaNav";
import { EmptyState, GetStarted } from "./components/EmptyState";
import { ExportMenu } from "./components/ExportMenu";
import { InvalidMap } from "./components/InvalidMap";
import { ThemeToggle } from "./components/ThemeToggle";
import { GlobalSearch } from "./components/GlobalSearch";
import { InventoryView } from "./inventory/InventoryView";
import { ProjectId } from "./components/CodeRef";
import { HelpDialog } from "./components/HelpDialog";
import { ExpandIcon, HelpIcon, LogoMark, NextIcon, PauseIcon, PlayIcon, PrevIcon } from "./components/Icons";
import { markTourSeen, Tour, tourSeen, type TourStep } from "./components/Tour";
import { Workspace } from "./components/Workspace";
import { HomeView } from "./home/HomeView";
import { keyJourneys } from "../../src/shared/home";
import { ProcessInspector } from "./process/ProcessInspector";
import { ProcessView } from "./process/ProcessView";
import { TraceInspector } from "./trace/TraceInspector";
import { TraceView } from "./trace/TraceView";
import { isTypingTarget, timeAgo } from "./util";
import { health } from "../../src/shared/health";
import { simplify } from "../../src/shared/plain";
import { HealthBadge } from "./components/HealthBadge";
import { storedMode, storeMode, type Mode } from "./mode";
import { SimpleHome } from "./simple/SimpleHome";
import { SimpleJourney } from "./simple/SimpleJourney";
import { SimpleParts } from "./simple/SimpleParts";

const STEP_MS = 1600;

type Tab = "home" | "architecture" | "traces" | "processes" | "inventory";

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
          : view === "architecture" || ["level", "focus", "sel", "edge", "trace"].some((k) => p.has(k))
            ? "architecture"
            : "home";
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
  const [wanted, setWanted] = useState<Mode>(storedMode);
  const [role, setRole] = useState<string | null>(null);
  const [pane, setPane] = useState<"both" | "list" | "picture">("both");
  const [slow, setSlow] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const searchRef = useRef<HTMLInputElement>(null);
  const globalSearchRef = useRef<HTMLInputElement>(null);
  const [inv, setInv] = useState<InventoryIntent>(initial.current.inv);
  const [refsRun, setRefsRun] = useState(0);
  const [changes, setChanges] = useState<{ projectId: string; report: CodeChanges } | null>(null);
  const [refs, setRefs] = useState<{ projectId: string; report: RefReport | null; error: string | null } | null>(null);
  const [compare, setCompare] = useState<{ label: string; before: MapV2 } | null>(null);
  const [compareNote, setCompareNote] = useState<string | null>(null);
  const [diffOpen, setDiffOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  /** Only the diagram: no top bar, no panels. */
  const [only, setOnly] = useState(false);
  const [help, setHelp] = useState(false);
  const [tourAt, setTourAt] = useState<number | null>(null);
  const [openRight, setOpenRight] = useState(0);
  const [showFailures, setShowFailures] = useState(() => {
    try {
      return localStorage.getItem("flow-diag:failures") === "show";
    } catch {
      return false;
    }
  });
  const toggleFailures = () =>
    setShowFailures((f) => {
      try {
        localStorage.setItem("flow-diag:failures", f ? "fold" : "show");
      } catch {
        /* storage off */
      }
      return !f;
    });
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
    onResync: () => {
      void loadProjects();
      if (projectId) void loadMap(projectId);
    },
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
  /** The same map in everyday words. */
  const plain = useMemo(() => (v2 ? simplify(v2) : null), [v2]);
  // Code paths and entry points only exist in the technical view: a link to one shows it.
  const mode: Mode = tab === "traces" || tab === "inventory" ? "technical" : wanted;
  const simple = mode === "simple";
  const chooseMode = (m: Mode) => {
    storeMode(m);
    setWanted(m);
    setPlaying(false);
    setOnly(false);
    setTourAt(null);
    if (m === "simple" && tab === "inventory") setTab("home");
    if (m === "simple" && tab === "traces") {
      const b = v2 && trace ? (tr.step ? businessStepsFor(v2, trace.id, tr.step)[0] : undefined) : undefined;
      const p = b ? { id: b.process, node: b.node } : v2 && trace ? processesUsingTrace(v2, trace.id).map((x) => ({ id: x.id, node: null }))[0] : undefined;
      if (p) openProcess(p.id, p.node);
      else setTab("home");
    }
  };
  const waiting = !!projectId && mapRes?.project.id !== projectId && !mapError;
  useEffect(() => {
    setSlow(false);
    if (!waiting) return;
    const t = window.setTimeout(() => setSlow(true), 4000);
    return () => window.clearTimeout(t);
  }, [waiting]);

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
    if (!focus.view && !focus.id && !focus.moduleId && focus.level === undefined) return setTab("home");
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
  const archGraph = useMemo(() => (archMap ? viewerGraph(archMap, arch.level, arch.focus) : null), [archMap, arch.level, arch.focus]);
  // Business areas are drawn once each; older links name them per container ("d:orders@api").
  const archSel = archGraph?.level === 2 && !archGraph.focus ? arch.sel?.replace(/@.*$/, "") ?? null : arch.sel;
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
    api
      .changes(projectId)
      .then((report) => live && setChanges({ projectId, report }))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [projectId, modifiedAt, refsRun]);
  const changesNow = changes && changes.projectId === projectId ? changes.report : null;
  const refsNow = refs && refs.projectId === projectId ? refs : null;
  const staleCount = refsNow?.report && !refsNow.report.noSource ? refsNow.report.stale.length + refsNow.report.empty.length : 0;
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

  const archPeek = useMemo(() => {
    if (!v2 || !archGraph || arch.edge || !archSel) return null;
    const node = archGraph.nodes.find((n) => n.id === archSel);
    if (!node) return null;
    const id = archSel.replace(/^\w+:/, "").replace(/@.*$/, "");
    const x = [...v2.containers, ...v2.domains, ...v2.modules, ...v2.actors].find((y) => y.id === id);
    return { title: node.name, ...(x?.summary ? { text: x.summary } : {}) };
  }, [v2, archGraph, arch.edge, archSel]);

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
  const procPeek = useMemo(() => {
    const n = proc && pr.node && !playing ? proc.nodes.find((x) => x.id === pr.node) : undefined;
    const text = n ? [n.detail, n.why, n.sla ? `Time limit: ${n.sla}` : ""].filter(Boolean).join(" ") : "";
    return n ? { title: n.label, ...(text ? { text } : {}) } : null;
  }, [proc, pr.node, playing]);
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

  // --- tour -----------------------------------------------------------------------
  const tour = useMemo<TourStep[]>(() => {
    if (!v2) return [];
    const first = keyJourneys(v2, 1)[0];
    const p = first && v2.processes.find((x) => x.id === first.id);
    const linked = p?.nodes.find((n) => n.implementedBy?.length);
    const ib = linked?.implementedBy?.[0];
    const t = ib && v2.traces.find((x) => x.id === ib.trace);
    const service = v2.containers.find((c) => c.kind === "service") ?? v2.containers[0];
    if (!p || !linked || !ib || !t || !service) return [];
    const codeStep = (ib.steps ?? []).find((n) => t.steps[n - 1]?.code?.length) ?? ib.steps?.[0] ?? 1;
    return [
      { title: "Your app at a glance", text: "This page says what the app does, in plain words. Come back to it any time with Home.", show: () => setTab("home") },
      {
        title: "What runs, and what it talks to",
        text: `Click any box to see what it does. Here is ${service.name} with everything it talks to. Double-click a box with › to look inside.`,
        show: () => {
          setTab("architecture");
          setArch({ level: 1, sel: `c:${service.id}`, edge: null, trace: null });
        },
      },
      { title: "What happens, step by step", text: `"${p.name}" reads from top to bottom. Press Play to walk through it, or click a step for details.`, show: () => openProcess(p.id) },
      { title: "The code behind a step", text: "Each step links to the real code: which part calls which, with the file and line to open in your editor. Press / to search anything, and ? for help.", show: () => openTrace(t.id, ib.steps ?? [], codeStep) },
    ];
  }, [v2, openProcess, openTrace]);
  const endTour = useCallback(() => {
    markTourSeen();
    setTourAt(null);
  }, []);
  const startTour = useCallback(() => {
    setWanted("technical");
    setHelp(false);
    setOnly(false);
    setTourAt(0);
  }, []);
  // First visit, and nobody asked for a particular page: offer the tour.
  const offered = useRef(false);
  useEffect(() => {
    if (offered.current || tour.length === 0) return;
    offered.current = true;
    if (tab === "home" && !simple && !tourSeen()) setTourAt(0);
  }, [tour, tab]);

  // --- URL ----------------------------------------------------------------
  useEffect(() => {
    const p = new URLSearchParams();
    if (projectId) p.set("project", projectId);
    if (tab === "home") {
      /* the project alone is the home page */
    } else if (tab === "architecture") {
      p.set("level", String(archGraph?.level ?? arch.level));
      const f = archGraph ? archGraph.focus : arch.focus;
      if (f) p.set("focus", f);
      if (archSel) p.set("sel", archSel);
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
  }, [projectId, tab, arch, archSel, archGraph, traceHighlight, tr, pr]);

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
      if (e.key === "?") {
        setHelp(true);
        e.preventDefault();
        return;
      }
      if (help) return;
      if (simple && (tab !== "processes" || e.key === "f" || e.key === "F" || e.key === " ")) return;
      if (only && e.key === "Escape") return setOnly(false);
      if (e.key === "f" || e.key === "F") {
        if (tab !== "home" && tab !== "inventory") setOnly((o) => !o);
        return;
      }
      if (tab === "home" || tab === "inventory") return;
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
  }, [next, prev, togglePlay, tab, help, only, crumbs, navigateArch, trace, showTraceOnArchitecture, openProcessForStep]);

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
  const state = changesNow && refsNow?.report ? health(changesNow, refsNow.report) : null;
  const affected = changesNow?.tracked ? changesNow.impact.journeys.filter((j) => j.reach === "lines") : [];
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
    body = (
      <div className="loading" aria-busy="true">
        {slow ? "Still loading. If this stays, close other flow-diag tabs and reload." : "Loading map…"}
      </div>
    );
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
          The map does not say yet what runs: the apps, services, databases and outside services that make up the project. Ask
          your agent to run <code>/flow-diag:map</code> in Claude Code, or "map this project with flow-diag" in other
          clients. This page updates as soon as the map is saved.
        </p>
      </EmptyState>
    );
  } else if (simple && plain && tab === "home") {
    body = <SimpleHome map={plain} role={role} onRole={setRole} onJourney={(id) => openProcess(id)} onBuilt={() => setTab("architecture")} onSearch={() => globalSearchRef.current?.focus()} />;
  } else if (simple && plain && tab === "architecture") {
    body = <SimpleParts key={projectId} map={plain} />;
  } else if (simple && plain && tab === "processes" && plain.processes.length) {
    const p = plain.processes.find((x) => x.id === pr.id) ?? plain.processes[0]!;
    const select = (node: string | null) => {
      setPlaying(false);
      setPr((x) => ({ ...x, id: p.id, node }));
    };
    body = (
      <Workspace
        view="simple"
        focus={false}
        leftName="Journeys"
        selection={null}
        left={
          <AreaNav
            ref={searchRef}
            map={plain}
            recentKey={`${projectId}:processes`}
            label="Journeys"
            entries={plain.processes.map((x) => ({ id: x.id, name: x.name, area: x.area, search: `${x.trigger.description} ${x.outcome}` }))}
            selected={p.id}
            onSelect={(id) => openProcess(id)}
            placeholder="Find a journey"
            empty={<>No journeys yet.</>}
          />
        }
      >
        <main className="stage">
          <div className="stage-head">
            <h1>{p.name}</h1>
            <div className="stage-actions">
              <div className="mode" role="group" aria-label="Show">
                {(["both", "list", "picture"] as const).map((x) => (
                  <button key={x} type="button" aria-pressed={pane === x} onClick={() => setPane(x)}>
                    {x === "both" ? "Both" : x === "list" ? "Steps" : "Picture"}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className={`simple-stage is-${pane}`}>
            {pane !== "picture" ? <SimpleJourney map={plain} process={p} selected={pr.node} onSelect={select} onTechnical={() => chooseMode("technical")} /> : null}
            {pane !== "list" ? <ProcessView map={plain} process={p} selected={pr.node} path={path} showAll={false} plain onSelect={(node) => { select(node); if (node && pane === "picture") setPane("both"); }} fitKey={`${projectId}:${p.id}:simple`} /> : null}
          </div>
        </main>
      </Workspace>
    );
  } else if (tab === "home" && v2 && projectId) {
    body = (
      <HomeView
        projectId={projectId}
        map={v2}
        stale={staleCount}
        changes={changesNow}
        uncovered={rows.filter((r) => r.status === "uncovered").length}
        onSearch={() => globalSearchRef.current?.focus()}
        onTour={startTour}
        onJourney={(id, step) => openProcess(id, step ?? null)}
        onJourneys={() => setTab("processes")}
        onPart={openBox}
        onPicture={() => {
          setTab("architecture");
          setArch({ level: 1, sel: null, edge: null, trace: null });
        }}
        onArea={openBox}
        onStale={() => openInventory({ query: "", status: "", showStale: true })}
        onUncovered={() => openInventory({ query: "", status: "uncovered", showStale: false })}
        onCompare={() => void startCompare({ source: "git", ref: "HEAD" })}
      />
    );
  } else if (tab === "architecture" && v2 && archGraph) {
    body = (
      <Workspace
        view="architecture"
        focus={only}
        leftName="Parts"
        left={<ArchNav ref={searchRef} map={v2} level={archGraph.level} focus={archGraph.focus} selected={archSel} onNavigate={navigateArch} />}
        selection={arch.edge ?? archSel}
        peek={archPeek}
        right={
          <ArchInspector
            map={v2}
            root={mapRes.project.root}
            graph={archGraph}
            selected={archSel}
            selectedEdge={arch.edge}
            onSelect={(sel) => setArch((a) => ({ ...a, sel, edge: null }))}
            onNavigate={navigateArch}
            onOpenTrace={(id) => openTrace(id)}
            onOpenProcess={(id) => openProcess(id)}
          />
        }
      >
        <main className="stage">
          <div className="stage-head">
            <Crumbs crumbs={crumbs} onNavigate={navigateArch} />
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
              <OnlyButton on={only} onToggle={() => setOnly((o) => !o)} />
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
            selected={archSel}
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
      </Workspace>
    );
  } else if (tab === "traces" && v2) {
    body = (
      <Workspace
        view="traces"
        focus={only}
        leftName="Code paths"
        left={
          <AreaNav
            ref={searchRef}
            map={v2}
            recentKey={`${projectId}:traces`}
            label="Code paths"
            entries={v2.traces.map((t) => ({ id: t.id, name: t.name, area: t.area, search: [t.entry?.name, ...t.covers.map((c) => c.name)].join(" ") }))}
            selected={tr.id}
            onSelect={(id) => openTrace(id)}
            placeholder="Find a code path"
            empty={<>No code paths yet. Run <code>/flow-diag:map</code> to trace the code.</>}
          />
        }
        selection={trace && tr.step ? `${trace.id}:${tr.step}` : null}
        peek={!playing && trace && tr.step ? { title: trace.steps[tr.step - 1]!.plain ?? trace.steps[tr.step - 1]!.label, text: trace.steps[tr.step - 1]!.action } : null}
        right={
          trace ? (
            <TraceInspector
              map={v2}
              root={mapRes.project.root}
              trace={trace}
              step={tr.step}
              onStep={(n) => setTr((t) => ({ ...t, step: n }))}
              onShowArchitecture={() => showTraceOnArchitecture(trace.id)}
              onOpenProcess={(id, node) => openProcess(id, node ?? null)}
            />
          ) : null
        }
      >
        <main className="stage">
          {trace ? (
            <>
              <div className="stage-head">
                <h1>{trace.name}</h1>
                <div className="stage-actions">
                  <Player position={position} length={length} playing={playing} onPrev={prev} onNext={next} onToggle={togglePlay} label="Step controls" />
                  <ExportMenu map={v2} target={{ view: "trace", trace }} />
                  <OnlyButton on={only} onToggle={() => setOnly((o) => !o)} />
                </div>
              </div>
              <Progress position={position} length={length} />
              <TraceView map={v2} trace={trace} step={tr.step} highlight={tr.mark} onStep={(n) => { setPlaying(false); setTr((t) => ({ ...t, step: n })); }} fitKey={`${projectId}:${trace.id}`} />
            </>
          ) : (
            <EmptyState title="No code paths yet">
              <p className="body">A code path shows how a request moves through the code, step by step. Ask your agent to run <code>/flow-diag:map</code>.</p>
            </EmptyState>
          )}
        </main>
      </Workspace>
    );
  } else if (tab === "processes" && v2) {
    const actors = [...new Set(v2.processes.map((p) => p.actor))];
    const triggers = [...new Set(v2.processes.map((p) => p.trigger.kind))];
    body = (
      <Workspace
        view="processes"
        focus={only}
        leftName="Journeys"
        selection={proc && pr.node ? `${proc.id}:${pr.node}` : null}
        peek={procPeek}
        openRight={openRight}
        right={
          proc ? (
            <ProcessInspector
              map={v2}
              process={proc}
              selected={pr.node}
              picks={pr.picks}
              onSelect={(node) => setPr((p) => ({ ...p, node }))}
              onPick={pick}
              onOpenTrace={(id, steps) => openTrace(id, steps)}
            />
          ) : null
        }
        left={<AreaNav
          ref={searchRef}
          map={v2}
          recentKey={`${projectId}:processes`}
          label="Journeys"
          entries={v2.processes
            .filter((p) => (!prFilter.actor || p.actor === prFilter.actor) && (!prFilter.trigger || p.trigger.kind === prFilter.trigger))
            .map((p) => ({ id: p.id, name: p.name, area: p.area, search: `${p.trigger.description} ${p.outcome}` }))}
          selected={pr.id}
          onSelect={(id) => openProcess(id)}
          placeholder="Find a journey"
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
          empty={prFilter.actor || prFilter.trigger ? <>No journey matches these filters.</> : <>No journeys yet. Run <code>/flow-diag:map</code>.</>}
        />}
      >
        <main className="stage">
          {proc ? (
            <>
              <div className="stage-head">
                <h1>{proc.name}</h1>
                {changesNow?.tracked && changesNow.impact.journeys.some((j) => j.id === proc.id && j.reach === "lines") ? (
                  <span className="chip chip-changed" title="The code behind this journey changed since the map was made. Ask your agent to run /flow-diag:refresh.">
                    Code changed
                  </span>
                ) : null}
                {proc.rules?.length ? (
                  <button type="button" className="chip" onClick={() => { setPr((p) => ({ ...p, node: null })); setOpenRight((n) => n + 1); }} title="The business rules of this journey">
                    Rules <span className="count">{proc.rules.length}</span>
                  </button>
                ) : null}
                <div className="stage-actions">
                  <Player position={position} length={length} playing={playing} onPrev={prev} onNext={next} onToggle={togglePlay} label="Step controls" />
                  {failurePaths(proc).size || sidePaths(proc).size ? (
                    <button type="button" className={`btn${showFailures ? " is-on" : ""}`} aria-pressed={showFailures} onClick={toggleFailures} title="Show every way through, failures included, or only the main one">
                      Every way
                    </button>
                  ) : null}
                  <ExportMenu map={v2} target={{ view: "process", process: proc }} />
                  <OnlyButton on={only} onToggle={() => setOnly((o) => !o)} />
                </div>
              </div>
              <Progress position={position} length={length} />
              <ProcessView map={v2} process={proc} selected={pr.node} path={path} showAll={showFailures} onSelect={(node) => { setPlaying(false); setPr((p) => ({ ...p, node })); }} fitKey={`${projectId}:${proc.id}`} />
            </>
          ) : (
            <EmptyState title="No journeys yet">
              <p className="body">A journey describes what happens in plain words, and links each step to the code. Ask your agent to run <code>/flow-diag:map</code>.</p>
            </EmptyState>
          )}
        </main>
      </Workspace>
    );
  }

  if (tab === "inventory" && v2 && mapRes?.status === "ok" && mapRes.project.id === projectId && !projectsError) {
    body = (
      <div className="workspace">
        <InventoryView
          key={`${projectId}:${inv.n}`}
          map={v2}
          root={mapRes.project.root}
          rows={rows}
          projectId={projectId!}
          onRepaired={() => setRefsRun((n) => n + 1)}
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

  const TABS: Array<[Tab, string, number | null]> = !v2 ? [] : simple
    ? [
        ["home", "Home", null],
        ["processes", "Journeys", null],
        ["architecture", "How it is built", null],
      ]
    : [
        ["home", "Home", null],
        ["architecture", "Architecture", null],
        ["processes", "Journeys", v2.processes.length],
        ["traces", "Code paths", v2.traces.length],
        ["inventory", "Starting points", v2.inventory.length],
      ];

  const TAB_HINT: Record<Tab, string> = {
    home: "What this app does, in plain words",
    architecture: "What runs and how the parts talk",
    processes: "What happens, step by step (business processes)",
    traces: "How it works in code (traces)",
    inventory: "Every page, endpoint and job (inventory)",
  };

  return (
    <ProjectId.Provider value={projectId}>
    <div className={`app${only ? " is-only" : ""}`}>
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
                setTab("home");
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
              <button key={id} type="button" className={`view-tab${tab === id ? " is-active" : ""}`} aria-current={tab === id ? "page" : undefined} title={TAB_HINT[id]} data-tab={id} onClick={() => setTab(id)}>
                {name}
                {count !== null ? <span className="view-tab-count">{count}</span> : null}
              </button>
            ))}
          </nav>
        ) : null}
        {v2 && plain ? <GlobalSearch ref={globalSearchRef} map={simple ? plain : v2} simple={simple} onGo={goSearch} /> : null}
        <div className="topbar-spacer" />
        {v2 ? (
          <HealthBadge health={state} updated={project?.modifiedAt ? timeAgo(project.modifiedAt, now) : ""}>
            {affected.length ? (
              <ul>
                {affected.map((j) => (
                  <li key={j.id}>
                    <button type="button" className="link-btn" onClick={() => openProcess(j.id)}>
                      {j.name}
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            {!simple && staleCount > 0 ? (
              <p>
                <button type="button" className="link-btn stale-badge" onClick={() => openInventory({ query: "", status: "", showStale: true })}>
                  {staleCount} link{staleCount === 1 ? "" : "s"} to the code to look at
                </button>
              </p>
            ) : null}
          </HealthBadge>
        ) : null}
        {link !== "live" ? (
          <span className={`link-state link-${link}`} role="status" title="Changes to the map do not show up by themselves right now">
            <span className="link-dot" aria-hidden="true" />
            <span className="link-text">{linkLabel}</span>
          </span>
        ) : null}
        {v2 ? (
          <div className="mode" role="group" aria-label="How much detail">
            {(["simple", "technical"] as const).map((m) => (
              <button key={m} type="button" aria-pressed={mode === m} onClick={() => chooseMode(m)} title={m === "simple" ? "Everyday words, no code" : "Everything, with the code"}>
                {m === "simple" ? "Simple" : "Technical"}
              </button>
            ))}
          </div>
        ) : null}
        <button type="button" className="icon-btn theme-toggle" onClick={() => setHelp(true)} aria-label="Help" title="Help and keys (?)">
          <HelpIcon />
        </button>
        <ThemeToggle />
      </header>
      {body}
      {help ? <HelpDialog simple={simple} onClose={() => setHelp(false)} onTour={tour.length ? startTour : null} /> : null}
      {tourAt !== null && tour[tourAt] ? <Tour steps={tour} at={tourAt} onMove={setTourAt} onEnd={endTour} /> : null}
    </div>
    </ProjectId.Provider>
  );
}

function OnlyButton({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <button type="button" className="btn only-btn" onClick={onToggle} aria-pressed={on} aria-label={on ? "Show everything again" : "Only the diagram"} title={on ? "Show everything again (Esc)" : "Only the diagram (F)"}>
      {on ? "Exit" : <ExpandIcon />}
    </button>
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

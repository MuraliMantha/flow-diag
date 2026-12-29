import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import type { ArchEdge, ArchGraph, ArchNode, Crumb } from "../../../src/shared/arch";
import { columnsFor, layoutArchitecture, type Route } from "../../../src/shared/band-layout";
import type { FlowMap } from "../../../src/shared/schema";
import { useDrawerWidth } from "../components/Workspace";
import { ZoomControls } from "../components/ZoomControls";
import { prefersReducedMotion } from "../util";
import { iconKey, KindIcon } from "./KindIcon";
import { usePanZoom, useZoomKeys } from "./usePanZoom";

interface Props {
  map: FlowMap;
  graph: ArchGraph;
  selected: string | null;
  selectedEdge: string | null;
  onSelect: (id: string | null) => void;
  onSelectEdge: (id: string | null) => void;
  onNavigate: (level: Crumb["level"], focus?: string, select?: string) => void;
  /** Changes when the view should re-fit (project, level or focus). */
  fitKey: string;
  /** A trace drawn on the map: its connections, the step numbers on each, and its boxes. */
  traceHighlight?: { id: string; name: string; edges: Map<string, number[]>; nodes: Set<string> } | null;
  onClearTrace?: () => void;
  onOpenTrace?: (id: string) => void;
  /** Compare mode: added, removed (ghost) and changed boxes. */
  marks?: ReadonlyMap<string, "added" | "removed" | "changed"> | null;
}

export type EdgeFamily = "sync" | "async" | "data" | "call" | "notify";
export function edgeFamily(kind: string): EdgeFamily {
  if (kind === "http" || kind === "ws") return "sync";
  if (kind === "queue" || kind === "event" || kind === "webhook") return "async";
  if (kind === "db" || kind === "cache" || kind === "storage") return "data";
  if (kind === "email" || kind === "sms" || kind === "push") return "notify";
  return "call";
}

const FAMILY_LABEL: Record<EdgeFamily, string> = {
  sync: "Asks and waits (request)",
  async: "Hands over for later (job, event)",
  data: "Reads or saves data",
  call: "Works inside the same program",
  notify: "Message to a person",
};

export const BOX_LEGEND: Array<{ key: string; label: string; tone: string }> = [
  { key: "person", label: "Person or caller", tone: "actor" },
  { key: "frontend", label: "App", tone: "frontend" },
  { key: "service", label: "Service", tone: "service" },
  { key: "worker", label: "Background worker", tone: "worker" },
  { key: "database", label: "Data store", tone: "data" },
  { key: "external", label: "Outside service", tone: "external" },
  { key: "domain", label: "Business area", tone: "domain" },
  { key: "module", label: "Code module", tone: "module" },
];

/** Colour family for a box. */
export function tone(n: Pick<ArchNode, "type" | "kind" | "external">): string {
  if (n.type === "actor") return "actor";
  if (n.type === "domain") return "domain";
  if (n.type === "module") return "module";
  if (n.type === "system") return "system";
  if (n.external) return "external";
  if (n.kind === "frontend") return "frontend";
  if (n.kind === "service" || n.kind === "realtime") return "service";
  if (n.kind === "worker" || n.kind === "scheduler") return "worker";
  return "data";
}

function pathOf(r: Route): string {
  return r.points.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ");
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
const hits = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Candidate label spots along a route: segment midpoints and quarter points, longest segments first. */
function candidates(r: Route): Array<{ x: number; y: number }> {
  const segs: Array<{ a: { x: number; y: number }; b: { x: number; y: number }; len: number }> = [];
  for (let i = 1; i < r.points.length; i++) {
    const a = r.points[i - 1]!;
    const b = r.points[i]!;
    segs.push({ a, b, len: Math.hypot(b.x - a.x, b.y - a.y) });
  }
  segs.sort((s, t) => t.len - s.len);
  return segs.flatMap(({ a, b }) => [0.5, 0.3, 0.7, 0.15, 0.85].map((f) => ({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f })));
}

/** Place each shown label where it covers no box and no other label, if such a spot exists. */
export function placeLabels(routes: Route[], boxes: Rect[]): Map<string, Rect> {
  const placed = new Map<string, Rect>();
  const taken: Rect[] = [];
  for (const r of routes) {
    const w = r.edge.label.length * 6.4 + 12;
    const at = (p: { x: number; y: number }): Rect => ({ x: p.x - w / 2, y: p.y - 10, w, h: 20 });
    const options = candidates(r).map(at);
    const free = options.find((o) => !taken.some((t) => hits(o, t)) && !boxes.some((b) => hits(o, b))) ?? options.find((o) => !taken.some((t) => hits(o, t))) ?? options[0]!;
    placed.set(r.id, free);
    taken.push(free);
  }
  return placed;
}

/** How long boxes take to move to their new place when the level or the map changes. */
const MOVE_MS = 420;
const EASE = "cubic-bezier(0.2, 0.7, 0.2, 1)";

/**
 * Animate from the previous picture to the new one (FLIP, in screen space, so a
 * change of zoom between levels is part of the motion): boxes that exist in
 * both glide and resize to their new place, so an opened container grows into
 * the group that holds its domains; new boxes fade in; lines appear once the
 * boxes have settled.
 */
function playMove(content: HTMLElement, before: Map<string, DOMRect>): void {
  let moved = 0;
  for (const el of content.querySelectorAll<HTMLElement>("[data-box]")) {
    const from = before.get(el.dataset.box!);
    const to = el.getBoundingClientRect();
    if (!from || to.width === 0 || el.offsetWidth === 0) {
      el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240, delay: MOVE_MS * 0.45, easing: "ease-out", fill: "backwards" });
      continue;
    }
    const z = to.width / el.offsetWidth;
    const dx = (from.left - to.left) / z;
    const dy = (from.top - to.top) / z;
    const sx = from.width / to.width;
    const sy = from.height / to.height;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(sx - 1) < 0.01 && Math.abs(sy - 1) < 0.01) continue;
    moved++;
    el.animate(
      [
        { transformOrigin: "0 0", transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})` },
        { transformOrigin: "0 0", transform: "none" },
      ],
      { duration: MOVE_MS, easing: EASE },
    );
  }
  if (moved === 0) return;
  for (const el of content.querySelectorAll<SVGElement>(".arch-edges")) {
    el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, delay: MOVE_MS * 0.7, easing: "ease-out", fill: "backwards" });
  }
}

/** 1.25px for one trace, growing on a log scale, never above 5px. */
const strokeFor = (e: ArchEdge) => Math.min(5, 1.25 + Math.log2(1 + e.traces.length) * 0.6);

export function ArchitectureView({ map, graph, selected, selectedEdge, onSelect, onSelectEdge, onNavigate, fitKey, traceHighlight, onClearTrace, onOpenTrace, marks }: Props) {
  const pz = usePanZoom();
  const { open, refit, room } = pz;
  const drawer = useDrawerWidth();
  const cols = room ? columnsFor(room) : 0;
  // What is on screen. It follows `graph` and `cols` one step behind, so the old positions can be read first.
  const [shown, setShown] = useState<{ graph: ArchGraph; cols: number } | null>(null);
  const [hover, setHover] = useState<{ id: string; x: number; y: number } | null>(null);
  const [legendOpen, setLegendOpen] = useState(false);
  const canvasRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const fitted = useRef<string | null>(null);
  /** Where each box was on screen just before a new layout replaced it. */
  const moveFrom = useRef<Map<string, DOMRect> | null>(null);

  useLayoutEffect(() => {
    if (!cols) return;
    const content = contentRef.current;
    if (content && !prefersReducedMotion()) {
      const at = new Map<string, DOMRect>();
      for (const el of content.querySelectorAll<HTMLElement>("[data-box]")) at.set(el.dataset.box!, el.getBoundingClientRect());
      moveFrom.current = at.size ? at : null;
    }
    setShown({ graph, cols });
  }, [graph, cols]);

  // Business areas: lines only for the selected card, or the picture is nothing but lines.
  const areas = shown?.graph.level === 2 && !shown.graph.focus;
  const lay = useMemo(
    () => (shown ? layoutArchitecture(shown.graph, shown.cols, areas ? (e) => (selectedEdge ? e.id === selectedEdge : !!selected && (e.from === selected || e.to === selected)) : undefined) : null),
    [shown, areas, areas ? selected : null, areas ? selectedEdge : null],
  );
  const result = shown;

  useLayoutEffect(() => {
    if (!lay || shown?.graph !== graph) return;
    if (fitted.current !== fitKey) {
      fitted.current = fitKey;
      open(lay.width, lay.height);
    } else refit(lay.width, lay.height);
  }, [lay, fitKey, graph, shown, open, refit, room]);
  useZoomKeys(pz, lay?.width ?? 0, lay?.height ?? 0);

  // A selection made elsewhere (search, list) may be below the fold.
  useEffect(() => {
    const el = pz.viewportRef.current;
    const b = selected && shown?.graph === graph ? lay?.boxes.find((x) => x.id === selected && !x.node.group) : null;
    if (!el || !b) return;
    const top = b.y * pz.zoom;
    if (top < el.scrollTop || top + b.h * pz.zoom > el.scrollTop + el.clientHeight - 60) el.scrollTo({ top: Math.max(0, top - el.clientHeight / 3), behavior: prefersReducedMotion() ? "auto" : "smooth" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, shown, graph]);

  // Hide the new picture until the zoom has landed, then play the move from where the boxes were.
  useLayoutEffect(() => {
    const before = moveFrom.current;
    const content = contentRef.current;
    moveFrom.current = null;
    if (!before || !content) return;
    content.classList.add("is-moving");
    let raf = requestAnimationFrame(() => {
      raf = requestAnimationFrame(() => {
        content.classList.remove("is-moving");
        playMove(content, before);
      });
    });
    return () => {
      cancelAnimationFrame(raf);
      content.classList.remove("is-moving");
    };
  }, [shown]);

  const edges = result?.graph.edges ?? [];
  const nodesById = useMemo(() => new Map((result?.graph.nodes ?? []).map((n) => [n.id, n])), [result]);
  const degree = useMemo(() => {
    const d = new Map<string, number>();
    for (const e of edges) {
      d.set(e.from, (d.get(e.from) ?? 0) + 1);
      d.set(e.to, (d.get(e.to) ?? 0) + 1);
    }
    return d;
  }, [edges]);

  // Select-to-focus: the selection, its neighbours and their edges stay; the rest fades.
  const focus = useMemo(() => {
    if (selectedEdge) {
      const e = edges.find((x) => x.id === selectedEdge);
      return e ? { nodes: new Set([e.from, e.to]), edges: new Set([e.id]) } : null;
    }
    if (!selected || !nodesById.has(selected)) {
      if (!traceHighlight) return null;
      const on = new Set(edges.filter((e) => traceHighlight.edges.has(e.id)).map((e) => e.id));
      return { nodes: new Set([...traceHighlight.nodes].filter((id) => nodesById.has(id))), edges: on };
    }
    const nodes = new Set([selected]);
    const near = new Set<string>();
    for (const e of edges) {
      if (e.from === selected || e.to === selected) {
        nodes.add(e.from);
        nodes.add(e.to);
        near.add(e.id);
      }
    }
    // A selected group keeps its contents.
    for (const n of nodesById.values()) if (n.parent === selected) nodes.add(n.id);
    return { nodes, edges: near };
  }, [selected, selectedEdge, edges, nodesById, traceHighlight]);

  const labels = useMemo(() => {
    if (!lay || !focus) return new Map<string, Rect & { text: string }>();
    const tracing = traceHighlight && !selected && !selectedEdge;
    const shown = lay.routes
      .filter((r) => focus.edges.has(r.id))
      .map((r) => (tracing ? { ...r, edge: { ...r.edge, label: traceHighlight.edges.get(r.id)?.join(", ") ?? "" } } : r));
    const leaves = lay.boxes.filter((b) => !b.node.group);
    return new Map([...placeLabels(shown, leaves)].map(([id, box]) => [id, { ...box, text: shown.find((r) => r.id === id)!.edge.label }]));
  }, [lay, focus, traceHighlight, selected, selectedEdge]);

  const hoverEdge = hover ? edges.find((e) => e.id === hover.id) ?? null : null;
  const traceName = useMemo(() => new Map(map.traces.map((t) => [t.id, t.name])), [map.traces]);
  const families = useMemo(() => [...new Set(edges.map((e) => edgeFamily(e.kind)))].sort(), [edges]);
  const tones = useMemo(() => new Set((result?.graph.nodes ?? []).map((n) => tone(n))), [result]);

  const onBackground = (e: MouseEvent) => {
    if ((e.target as HTMLElement).closest(".arch-node, .arch-edge-hit, .arch-group-head")) return;
    onSelect(null);
    onSelectEdge(null);
  };

  const nodeKey = (n: ArchNode) => (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "Enter" && selected === n.id && n.drill) {
      e.preventDefault();
      onNavigate(n.drill.level, n.drill.focus);
    }
  };

  const hint = (n: ArchNode) => (n.drill ? `Double-click to see ${n.drill.level === 1 ? "what runs" : n.drill.level === 2 ? "its business areas" : "its code modules"}` : undefined);
  const openLevel = (n: ArchNode) => n.drill && onNavigate(n.drill.level, n.drill.focus);
  // The first click can open the details and move the picture, so the second one may land beside the box.
  // A double-click belongs to the box that was clicked first.
  const first = useRef<{ id: string; x: number; y: number } | null>(null);
  const onClickCapture = (e: MouseEvent) => {
    const was = first.current;
    if (e.detail === 2 && was && Math.abs(e.clientX - was.x) < 6 && Math.abs(e.clientY - was.y) < 6) {
      first.current = null;
      const n = graph.nodes.find((x) => x.id === was.id);
      if (n?.drill) {
        e.stopPropagation();
        openLevel(n);
      }
      return;
    }
    const id = (e.target as Element).closest("button")?.closest<HTMLElement>("[data-box]")?.dataset.box;
    first.current = id && e.detail === 1 ? { id, x: e.clientX, y: e.clientY } : null;
  };

  return (
    <div className="canvas arch-canvas" ref={canvasRef} data-ready={result?.graph === graph ? "1" : "0"} aria-busy={result?.graph !== graph}>
      <div ref={pz.viewportRef} className="canvas-viewport" {...pz.handlers} onClickCapture={onClickCapture} onClick={onBackground} role="region" aria-label="Architecture map">
        {lay ? (
          <div className="canvas-center" style={{ paddingRight: drawer }}>
            <div style={{ width: lay.width * pz.zoom, height: lay.height * pz.zoom + 56 }}>
              <div ref={contentRef} className="canvas-content arch-content" style={{ width: lay.width, height: lay.height, transform: `scale(${pz.zoom})` }}>
                {lay.bands.map((b) => (
                  <div key={b.label} className="arch-band" style={{ top: b.y, minHeight: b.h }}>
                    {b.label}
                  </div>
                ))}
                {lay.boxes
                  .filter((b) => b.node.group)
                  .map((b) => (
                    <div
                      key={b.id}
                      data-box={b.id}
                      className={`arch-group tone-${tone(b.node)}${marks?.get(b.id) ? ` is-diff-${marks.get(b.id)}` : ""}${focus && !focus.nodes.has(b.id) && ![...focus.nodes].some((id) => nodesById.get(id)?.parent === b.id) ? " is-faded" : ""}${selected === b.id ? " is-selected" : ""}`}
                      style={{ left: b.x, top: b.y, width: b.w, height: b.h }}
                    >
                      <button
                        type="button"
                        className="arch-group-head"
                        onClick={() => onSelect(selected === b.id ? null : b.id)}
                        title={hint(b.node)}
                      >
                        <KindIcon name={iconKey(b.node.type, b.node.kind)} size={14} />
                        <span className="arch-group-name">{b.node.name}</span>
                        {b.node.type !== "system" && b.node.sub ? <span className="arch-group-sub">{b.node.sub}</span> : null}
                      </button>
                    </div>
                  ))}

                <svg className="edges arch-edges" width={lay.width} height={lay.height}>
                  <defs>
                    <marker id="arch-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" orient="auto-start-reverse">
                      <path d="M 0 0 L 10 5 L 0 10 z" className="arch-arrow" />
                    </marker>
                    <marker id="arch-arrow-on" viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" orient="auto-start-reverse">
                      <path d="M 0 0 L 10 5 L 0 10 z" className="arch-arrow-on" />
                    </marker>
                  </defs>
                  {lay.routes.map((r) => {
                    const on = focus?.edges.has(r.id) ?? false;
                    const faded = focus !== null && !on;
                    return (
                      <g key={r.id} className={`arch-edge fam-${edgeFamily(r.edge.kind)}${on ? " is-on" : ""}${faded ? " is-faded" : ""}`}>
                        <path d={pathOf(r)} className="arch-edge-line" strokeWidth={strokeFor(r.edge)} markerEnd={on ? "url(#arch-arrow-on)" : "url(#arch-arrow)"} />
                        <path
                          d={pathOf(r)}
                          className="arch-edge-hit"
                          data-no-pan
                          onPointerEnter={(e) => setHover({ id: r.id, x: e.clientX, y: e.clientY })}
                          onPointerMove={(e) => setHover({ id: r.id, x: e.clientX, y: e.clientY })}
                          onPointerLeave={() => setHover((h) => (h?.id === r.id ? null : h))}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectEdge(selectedEdge === r.id ? null : r.id);
                          }}
                        />
                      </g>
                    );
                  })}
                  {[...labels.entries()].map(([id, box]) => (
                    <g key={`l-${id}`} className={`arch-edge-label${traceHighlight && !selected && !selectedEdge ? " is-step" : ""}`} transform={`translate(${box.x}, ${box.y})`}>
                      <rect width={box.w} height={box.h} rx={10} />
                      <text x={box.w / 2} y={14} textAnchor="middle">
                        {box.text}
                      </text>
                    </g>
                  ))}
                </svg>

                {lay.boxes
                  .filter((b) => !b.node.group)
                  .map((b) => {
                    const n = b.node;
                    const isSel = selected === n.id;
                    return (
                      <button
                        key={b.id}
                        data-box={b.id}
                        type="button"
                        className={`arch-node tone-${tone(n)}${marks?.get(n.id) ? ` is-diff-${marks.get(n.id)}` : ""}${n.type === "actor" ? " is-actor" : ""}${n.collapsed ? " is-collapsed" : ""}${isSel ? " is-selected" : ""}${focus && !focus.nodes.has(n.id) ? " is-faded" : ""}${n.drill ? " is-drillable" : ""}`}
                        style={{ left: b.x, top: b.y, width: b.w, height: b.h }}
                        onClick={() => {
                          onSelectEdge(null);
                          onSelect(isSel ? null : n.id);
                        }}
                        onKeyDown={nodeKey(n)}
                        aria-pressed={isSel}
                        aria-label={`${n.name}${n.sub ? `, ${n.sub}` : ""}${marks?.get(n.id) ? `, ${marks.get(n.id) === "added" ? "new" : marks.get(n.id)}` : ""}, ${n.type === "container" ? n.kind : n.type}, ${degree.get(n.id) ?? 0} connections${n.drill ? ". Press Enter again to open." : ""}`}
                        title={hint(n)}
                      >
                        <span className="arch-node-icon">
                          <KindIcon name={iconKey(n.type, n.kind)} />
                        </span>
                        <span className="arch-node-text">
                          <span className="arch-node-name">{n.name}</span>
                          {n.sub ? (
                            <>
                              {" "}
                              <span className="arch-node-sub" title={n.sub}>{n.sub}</span>
                            </>
                          ) : null}
                        </span>
                        {n.drill ? <span className="arch-node-more" aria-hidden="true">›</span> : null}
                        {marks?.get(n.id) ? <span className={`arch-diff-badge is-${marks.get(n.id)}`}>{marks.get(n.id) === "added" ? "new" : marks.get(n.id)}</span> : null}
                      </button>
                    );
                  })}
              </div>
            </div>
          </div>
        ) : (
          <div className="loading" aria-busy="true" />
        )}
      </div>

      {hoverEdge && hover ? (
        <div
          className="arch-tooltip"
          role="tooltip"
          style={{
            left: hover.x - (canvasRef.current?.getBoundingClientRect().left ?? 0) + 14,
            top: hover.y - (canvasRef.current?.getBoundingClientRect().top ?? 0) + 14,
          }}
        >
          <strong>
            {nodesById.get(hoverEdge.from)?.name} → {nodesById.get(hoverEdge.to)?.name}
          </strong>
          <span className="muted small">
            {hoverEdge.kind} · {hoverEdge.traces.length} code path{hoverEdge.traces.length === 1 ? "" : "s"}
            {hoverEdge.declared && hoverEdge.traces.length === 0 ? " (declared)" : ""}
          </span>
          {hoverEdge.traces.length > 0 ? (
            <ul>
              {hoverEdge.traces.slice(0, 6).map((t) => (
                <li key={t}>{traceName.get(t) ?? t}</li>
              ))}
              {hoverEdge.traces.length > 6 ? <li className="muted">and {hoverEdge.traces.length - 6} more (click the line)</li> : null}
            </ul>
          ) : null}
        </div>
      ) : null}

      {areas && !selected && !selectedEdge ? <p className="arch-tip">Click a business area to see what it uses. Double-click to open it.</p> : null}

      {traceHighlight ? (
        <div className="arch-trace-banner" role="status">
          <span className="muted small">Showing</span>
          {onOpenTrace ? (
            <button type="button" className="link-btn" onClick={() => onOpenTrace(traceHighlight.id)} title="Back to the sequence">
              {traceHighlight.name}
            </button>
          ) : (
            <strong>{traceHighlight.name}</strong>
          )}
          <span className="muted small">numbers are steps</span>
          {onClearTrace ? (
            <button type="button" className="icon-btn icon-btn-sm" onClick={onClearTrace} aria-label="Stop showing the trace" title="Stop showing the trace">
              ×
            </button>
          ) : null}
        </div>
      ) : null}

      {!legendOpen ? (
        <button type="button" className="btn arch-legend-show" onClick={() => setLegendOpen(true)}>
          What do the colours mean?
        </button>
      ) : null}
      <div className="arch-legend" aria-label="Legend" hidden={!legendOpen}>
        <button type="button" className="icon-btn icon-btn-sm arch-legend-hide" onClick={() => setLegendOpen(false)} aria-label="Hide the legend" title="Hide the legend">
          ×
        </button>
        <ul className="arch-legend-boxes">
          {BOX_LEGEND.filter((l) => tones.has(l.tone)).map((l) => (
            <li key={l.key} className={`tone-${l.tone}`}>
              <KindIcon name={l.key} size={13} />
              {l.label}
            </li>
          ))}
        </ul>
        {families.length > 0 ? (
          <ul className="arch-legend-lines">
            {families.map((f) => (
              <li key={f}>
                <svg width="26" height="8" aria-hidden="true">
                  <line x1="1" y1="4" x2="25" y2="4" className={`arch-legend-line fam-${f}`} />
                </svg>
                {FAMILY_LABEL[f]}
              </li>
            ))}
          </ul>
        ) : null}
        <p className="arch-legend-note">A thicker line is used by more code paths. Double-click a box with › to open it.</p>
      </div>

      {lay ? <ZoomControls pz={pz} width={lay.width} height={lay.height} /> : null}
    </div>
  );
}

/** Where you are, each step a way back up. */
export function Crumbs({ crumbs, onNavigate }: { crumbs: Crumb[]; onNavigate: Props["onNavigate"] }) {
  return (
    <nav className="crumbs" aria-label="Level">
      <ol>
        {crumbs.map((c, i) => (
          <li key={`${c.level}:${c.focus ?? ""}`}>
            {i < crumbs.length - 1 ? (
              <button type="button" className="crumb" onClick={() => onNavigate(c.level, c.focus)}>
                {c.label}
              </button>
            ) : (
              <h1 className="crumb is-current" aria-current="page">
                {c.label}
              </h1>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

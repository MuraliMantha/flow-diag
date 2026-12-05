import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import type { ArchEdge, ArchGraph, ArchNode, Crumb } from "../../../src/shared/arch";
import type { ArchLayout, Route } from "../../../src/shared/arch-layout";
import type { FlowMap } from "../../../src/shared/schema";
import { FitIcon, MinusIcon, PlusIcon } from "../components/Icons";
import { prefersReducedMotion } from "../util";
import { layout as runLayout } from "./elk";
import { iconKey, KindIcon } from "./KindIcon";
import { usePanZoom } from "./usePanZoom";

interface Props {
  map: FlowMap;
  graph: ArchGraph;
  crumbs: Crumb[];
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

/** Box names are 13px; never open a level with them below 12px on screen. */
const READABLE_ZOOM = 12 / 13;
/** Room above the map for the breadcrumb, and below it for the legend, so neither covers a box. */
const TOP_SPACE = 52;
const LEGEND_SPACE = 132;
const EXTRA = TOP_SPACE + LEGEND_SPACE;

export type EdgeFamily = "sync" | "async" | "data" | "call" | "notify";
export function edgeFamily(kind: string): EdgeFamily {
  if (kind === "http" || kind === "ws") return "sync";
  if (kind === "queue" || kind === "event" || kind === "webhook") return "async";
  if (kind === "db" || kind === "cache" || kind === "storage") return "data";
  if (kind === "email" || kind === "sms" || kind === "push") return "notify";
  return "call";
}

const FAMILY_LABEL: Record<EdgeFamily, string> = {
  sync: "Request (http, ws)",
  async: "Async (queue, event, webhook)",
  data: "Data (db, cache, storage)",
  call: "In-process call",
  notify: "Message to a person",
};

export const BOX_LEGEND: Array<{ key: string; label: string; tone: string }> = [
  { key: "person", label: "Actor", tone: "actor" },
  { key: "frontend", label: "Frontend", tone: "frontend" },
  { key: "service", label: "Service", tone: "service" },
  { key: "worker", label: "Worker / scheduler", tone: "worker" },
  { key: "database", label: "Data store", tone: "data" },
  { key: "external", label: "External system", tone: "external" },
  { key: "domain", label: "Domain", tone: "domain" },
  { key: "module", label: "Module", tone: "module" },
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

export function ArchitectureView({ map, graph, crumbs, selected, selectedEdge, onSelect, onSelectEdge, onNavigate, fitKey, traceHighlight, onClearTrace, onOpenTrace, marks }: Props) {
  const [result, setResult] = useState<{ graph: ArchGraph; layout: ArchLayout } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hover, setHover] = useState<{ id: string; x: number; y: number } | null>(null);
  const [legendOpen, setLegendOpen] = useState(true);
  const pz = usePanZoom();
  const canvasRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const fitted = useRef<string | null>(null);
  /** Where each box was on screen just before a new layout replaced it. */
  const moveFrom = useRef<Map<string, DOMRect> | null>(null);

  useEffect(() => {
    let live = true;
    runLayout(graph)
      .then((layout) => {
        if (!live) return;
        const content = contentRef.current;
        if (content && !prefersReducedMotion()) {
          const at = new Map<string, DOMRect>();
          for (const el of content.querySelectorAll<HTMLElement>("[data-box]")) at.set(el.dataset.box!, el.getBoundingClientRect());
          moveFrom.current = at.size ? at : null;
        }
        setResult({ graph, layout });
        setError(null);
      })
      .catch((err: unknown) => live && setError((err as Error).message ?? String(err)));
    return () => {
      live = false;
    };
  }, [graph]);

  const lay = result?.layout ?? null;

  useLayoutEffect(() => {
    if (!lay || fitted.current === fitKey || result?.graph !== graph) return;
    fitted.current = fitKey;
    pz.fit(lay.width, lay.height + EXTRA, READABLE_ZOOM);
  }, [lay, fitKey, graph, result, pz]);

  // Hide the new picture until the fit (zoom, then scroll on the next frame) has
  // landed, then play the move from where the boxes were.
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
  }, [result]);

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "+" || e.key === "=") pz.zoomAround(pz.zoom * 1.2);
      else if (e.key === "-" || e.key === "_") pz.zoomAround(pz.zoom / 1.2);
      else if (e.key === "0" && lay) pz.fit(lay.width, lay.height + EXTRA);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pz, lay]);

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

  const hint = (n: ArchNode) =>
    n.drill ? (n.drill.level === 1 ? "Double-click to see the containers" : n.drill.level === 2 ? "Double-click to see its domains" : "Double-click to see its modules") : undefined;

  return (
    <div className="canvas arch-canvas" ref={canvasRef} data-ready={result?.graph === graph ? "1" : "0"} aria-busy={result?.graph !== graph}>
      <nav className="crumbs" aria-label="Level">
        <ol>
          {crumbs.map((c, i) => (
            <li key={`${c.level}:${c.focus ?? ""}`}>
              {i < crumbs.length - 1 ? (
                <button type="button" className="crumb" onClick={() => onNavigate(c.level, c.focus)}>
                  {c.label}
                </button>
              ) : (
                <span className="crumb is-current" aria-current="page">
                  {c.label}
                </span>
              )}
            </li>
          ))}
        </ol>
      </nav>

      <div ref={pz.viewportRef} className="canvas-viewport" {...pz.handlers} onClick={onBackground} role="region" aria-label="Architecture map">
        {lay ? (
          <div className="canvas-center">
            <div style={{ width: lay.width * pz.zoom, height: (lay.height + EXTRA) * pz.zoom, paddingTop: TOP_SPACE * pz.zoom }}>
              <div ref={contentRef} className="canvas-content arch-content" style={{ width: lay.width, height: lay.height, transform: `scale(${pz.zoom})` }}>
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
                        onDoubleClick={() => b.node.drill && onNavigate(b.node.drill.level, b.node.drill.focus)}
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
                        onDoubleClick={() => n.drill && onNavigate(n.drill.level, n.drill.focus)}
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
                              <span className="arch-node-sub">{n.sub}</span>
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
          <div className="loading" aria-busy="true">
            {error ? `Could not lay out this level: ${error}` : "Laying out…"}
          </div>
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
            {hoverEdge.kind} · {hoverEdge.traces.length} trace{hoverEdge.traces.length === 1 ? "" : "s"}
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

      {traceHighlight ? (
        <div className="arch-trace-banner" role="status">
          <span className="muted small">Trace</span>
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
          Legend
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
        <p className="arch-legend-note">Line width = number of traces. Double-click a box with › to open it.</p>
      </div>

      <div className="zoom-controls" role="group" aria-label="Zoom">
        <button type="button" className="icon-btn" onClick={() => pz.zoomAround(pz.zoom / 1.2)} aria-label="Zoom out" title="Zoom out (-)">
          <MinusIcon />
        </button>
        <span className="zoom-value" aria-live="polite">
          {Math.round(pz.zoom * 100)}%
        </span>
        <button type="button" className="icon-btn" onClick={() => pz.zoomAround(pz.zoom * 1.2)} aria-label="Zoom in" title="Zoom in (+)">
          <PlusIcon />
        </button>
        <button type="button" className="icon-btn" onClick={() => lay && pz.fit(lay.width, lay.height + EXTRA)} aria-label="Fit to screen" title="Fit to screen (0)">
          <FitIcon />
        </button>
      </div>
    </div>
  );
}

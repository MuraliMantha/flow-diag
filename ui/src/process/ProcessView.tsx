import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { FlowMap, Process } from "../../../src/shared/schema";
import { swimlaneLayout, type LaneNode } from "../../../src/shared/swimlane";
import { KindIcon } from "../arch/KindIcon";
import { usePanZoom } from "../arch/usePanZoom";
import { FitIcon, MinusIcon, PlusIcon } from "../components/Icons";

interface Props {
  map: FlowMap;
  process: Process;
  selected: string | null;
  /** The path being played (happy path or the picked branches). */
  path: string[];
  onSelect: (id: string | null) => void;
  fitKey: string;
}

/** Step labels are 13px; never open a process with them below 12px on screen. */
const READABLE_ZOOM = 12 / 13;

function shape(n: LaneNode) {
  const { x, y, w, h } = n;
  if (n.type === "start" || n.type === "end") return <circle cx={x} cy={y} r={w / 2} />;
  if (n.type === "decision") return <polygon points={`${x},${y - h / 2} ${x + w / 2},${y} ${x},${y + h / 2} ${x - w / 2},${y}`} />;
  return <rect x={x - w / 2} y={y - h / 2} width={w} height={h} rx={n.type === "wait" ? h / 2 : 10} />;
}

const TYPE_NAME: Record<LaneNode["type"], string> = {
  start: "Start",
  step: "Step",
  decision: "Decision",
  wait: "Wait",
  end: "End",
  failure: "Failure",
};

export function ProcessView({ map, process, selected, path, onSelect, fitKey }: Props) {
  const lay = useMemo(() => swimlaneLayout(map, process), [map, process]);
  const pz = usePanZoom();
  const fitted = useRef<string | null>(null);
  const [scrollLeft, setScrollLeft] = useState(0);
  const byId = useMemo(() => new Map(process.nodes.map((n) => [n.id, n])), [process]);
  const onPath = useMemo(() => new Set(path), [path]);
  const pathEdges = useMemo(() => new Set(path.slice(1).map((id, i) => `${path[i]}>${id}`)), [path]);
  const reached = selected && onPath.has(selected) ? new Set(path.slice(0, path.indexOf(selected) + 1)) : null;

  useLayoutEffect(() => {
    if (fitted.current === fitKey) return;
    fitted.current = fitKey;
    pz.fit(lay.width, lay.height, READABLE_ZOOM, "start");
  }, [fitKey, lay, pz]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "+" || e.key === "=") pz.zoomAround(pz.zoom * 1.2);
      else if (e.key === "-" || e.key === "_") pz.zoomAround(pz.zoom / 1.2);
      else if (e.key === "0") pz.fit(lay.width, lay.height, undefined, "start");
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pz, lay]);

  // Keep the selected node on screen while playing.
  useEffect(() => {
    const el = pz.viewportRef.current;
    const n = selected ? lay.nodes.find((x) => x.id === selected) : null;
    if (!el || !n) return;
    const x = n.x * pz.zoom;
    const y = n.y * pz.zoom;
    if (x < el.scrollLeft + 60 || x > el.scrollLeft + el.clientWidth - 60 || y < el.scrollTop + 40 || y > el.scrollTop + el.clientHeight - 40) {
      el.scrollTo({ left: Math.max(0, x - el.clientWidth / 2), top: Math.max(0, y - el.clientHeight / 2), behavior: "smooth" });
    }
  }, [selected, lay, pz.zoom, pz.viewportRef]);

  return (
    <div className="canvas proc-canvas" data-ready="1">
      <div
        ref={pz.viewportRef}
        className="canvas-viewport"
        {...pz.handlers}
        onScroll={(e) => setScrollLeft(e.currentTarget.scrollLeft)}
        onClick={(e) => {
          if (!(e.target as Element).closest(".proc-node")) onSelect(null);
        }}
        role="region"
        aria-label={`Process: ${process.name}`}
      >
        <div className="canvas-center">
          <div style={{ width: lay.width * pz.zoom, height: lay.height * pz.zoom }}>
            <div className="canvas-content proc-content" style={{ width: lay.width, height: lay.height, transform: `scale(${pz.zoom})` }}>
              <svg className="proc-svg" width={lay.width} height={lay.height}>
                <defs>
                  <marker id="proc-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="9" markerHeight="9" orient="auto-start-reverse">
                    <path d="M 0 0 L 10 5 L 0 10 z" className="proc-arrowhead" />
                  </marker>
                  <marker id="proc-arrow-on" viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" orient="auto-start-reverse">
                    <path d="M 0 0 L 10 5 L 0 10 z" className="proc-arrowhead-on" />
                  </marker>
                </defs>
                {lay.lanes.map((l, i) => (
                  <g key={l.id} className={`proc-lane${i % 2 ? " is-odd" : ""}`}>
                    <rect x={0} y={l.y} width={lay.width} height={l.height} />
                    <line x1={lay.laneHeader} y1={l.y} x2={lay.laneHeader} y2={l.y + l.height} />
                  </g>
                ))}
                {lay.edges.map((e) => {
                  const on = pathEdges.has(e.id);
                  const lit = on && reached?.has(e.to);
                  return (
                    <g key={e.id} className={`proc-edge${e.happy ? " is-happy" : ""}${on ? " is-path" : ""}${lit ? " is-lit" : ""}${e.back ? " is-back" : ""}`}>
                      <polyline points={e.points.map((p) => `${p.x},${p.y}`).join(" ")} markerEnd={lit ? "url(#proc-arrow-on)" : "url(#proc-arrow)"} />
                    </g>
                  );
                })}
                {lay.edges
                  .filter((e) => e.label && e.labelAt)
                  .map((e) => (
                    <g key={`l-${e.id}`} className={`proc-branch${pathEdges.has(e.id) ? " is-path" : ""}`} transform={`translate(${e.labelAt!.x}, ${e.labelAt!.y})`}>
                      <rect x={-4} y={-12} width={e.label!.length * 6.6 + 12} height={17} rx={8} />
                      <text x={2} y={1}>
                        {e.label}
                      </text>
                    </g>
                  ))}
                {lay.nodes.map((n) => (
                  <g key={n.id} className={`proc-shape proc-${n.type}${selected === n.id ? " is-selected" : ""}${reached?.has(n.id) ? " is-lit" : ""}${onPath.has(n.id) ? "" : " is-off"}`}>
                    {shape(n)}
                    {n.type === "end" ? <circle cx={n.x} cy={n.y} r={n.w / 2 - 6} className="proc-end-inner" /> : null}
                  </g>
                ))}
              </svg>

              {lay.lanes.map((l, i) => (
                <div
                  key={l.id}
                  className={`proc-lane-head${i % 2 ? " is-odd" : ""}${scrollLeft > 0 ? " is-stuck" : ""}`}
                  style={{ top: l.y, height: l.height, width: lay.laneHeader, transform: `translateX(${scrollLeft / pz.zoom}px)` }}
                >
                  <KindIcon name={l.id === "system" ? "system" : l.kind === "external" ? "actor-external" : l.kind === "system" ? "scheduler" : "person"} size={16} />
                  <span>{l.name}</span>
                </div>
              ))}

              {lay.nodes.map((n) => {
                const node = byId.get(n.id)!;
                const impl = node.implementedBy?.length ?? 0;
                const round = n.type === "start" || n.type === "end";
                return (
                  <button
                    key={n.id}
                    type="button"
                    className={`proc-node proc-node-${n.type}${round ? " is-round" : ""}${selected === n.id ? " is-selected" : ""}`}
                    data-node={n.id}
                    style={round ? { left: n.x - 80, top: n.y - n.h / 2, width: 160, height: n.h + 40 } : { left: n.x - n.w / 2, top: n.y - n.h / 2, width: n.w, height: n.h }}
                    onClick={() => onSelect(selected === n.id ? null : n.id)}
                    aria-pressed={selected === n.id}
                    aria-label={`${TYPE_NAME[n.type]}: ${n.label}${impl ? `, implemented by ${impl} trace${impl === 1 ? "" : "s"}` : ""}`}
                    title={n.label}
                  >
                    <span className="proc-node-label">{n.label}</span>
                    {impl ? (
                      <span className="proc-node-impl" aria-hidden="true" title="Has technical steps">
                        ⚙
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      <div className="zoom-controls" role="group" aria-label="Zoom">
        <button type="button" className="icon-btn" onClick={() => pz.zoomAround(pz.zoom / 1.2)} aria-label="Zoom out" title="Zoom out (-)">
          <MinusIcon />
        </button>
        <span className="zoom-value">{Math.round(pz.zoom * 100)}%</span>
        <button type="button" className="icon-btn" onClick={() => pz.zoomAround(pz.zoom * 1.2)} aria-label="Zoom in" title="Zoom in (+)">
          <PlusIcon />
        </button>
        <button type="button" className="icon-btn" onClick={() => pz.fit(lay.width, lay.height, undefined, "start")} aria-label="Fit to screen" title="Fit (0)">
          <FitIcon />
        </button>
      </div>
    </div>
  );
}

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { FlowMap, Process } from "../../../src/shared/schema";
import { foldText, nodePath, swimlaneLayout, unfoldFor, type LaneNode } from "../../../src/shared/swimlane";
import { KindIcon } from "../arch/KindIcon";
import { usePanZoom, useZoomKeys } from "../arch/usePanZoom";
import { useDrawerWidth } from "../components/Workspace";
import { ZoomControls } from "../components/ZoomControls";
import { prefersReducedMotion } from "../util";

interface Props {
  map: FlowMap;
  process: Process;
  selected: string | null;
  /** The path being played (happy path or the picked branches). */
  path: string[];
  onSelect: (id: string | null) => void;
  /** Show every way through, or only the main one with the rest behind "+2 other ways". */
  showAll: boolean;
  fitKey: string;
  /** Simple view: no word about code. */
  plain?: boolean;
}

const TYPE_NAME: Record<LaneNode["type"], string> = {
  start: "Start",
  step: "Step",
  decision: "Decision",
  wait: "Wait",
  end: "End",
  failure: "Failure",
};

export function ProcessView({ map, process, selected, path, onSelect, showAll, fitKey, plain }: Props) {
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => setOpened(new Set()), [process.id, showAll]);
  const lay = useMemo(() => {
    if (showAll) return swimlaneLayout(map, process);
    const base = swimlaneLayout(map, process, { open: opened });
    // Never leave the selected step (from a link, a search or a picked branch) hidden.
    const need = selected && !base.nodes.some((n) => n.id === selected) ? unfoldFor(process, selected) : [];
    return need.length ? swimlaneLayout(map, process, { open: new Set([...opened, ...need]) }) : base;
  }, [map, process, opened, showAll, selected]);
  const pz = usePanZoom();
  const { open, refit, room } = pz;
  const fitted = useRef<string | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [legend, setLegend] = useState(false);
  const byId = useMemo(() => new Map(process.nodes.map((n) => [n.id, n])), [process]);
  const onPath = useMemo(() => new Set(path), [path]);
  const pathEdges = useMemo(() => new Set(path.slice(1).map((id, i) => `${path[i]}>${id}`)), [path]);
  const reached = selected && onPath.has(selected) ? new Set(path.slice(0, path.indexOf(selected) + 1)) : null;
  const drawer = useDrawerWidth();

  useLayoutEffect(() => {
    if (fitted.current !== fitKey) {
      fitted.current = fitKey;
      open(lay.width, lay.height);
    } else refit(lay.width, lay.height);
  }, [fitKey, lay, open, refit, room]);
  useZoomKeys(pz, lay.width, lay.height);

  // Keep the selected step on screen while playing, clear of the details drawer.
  useEffect(() => {
    const el = pz.viewportRef.current;
    const n = selected ? lay.nodes.find((x) => x.id === selected) : null;
    if (!el || !n) return;
    const offset = Math.max(0, (el.scrollWidth - drawer - lay.width * pz.zoom) / 2);
    const x = offset + n.x * pz.zoom;
    const y = n.y * pz.zoom;
    const half = (n.w / 2) * pz.zoom;
    const wide = el.clientWidth - drawer;
    const left = x - half < el.scrollLeft + 8 || x + half > el.scrollLeft + wide - 8 ? Math.max(0, x - wide / 2) : el.scrollLeft;
    const top = y - 90 < el.scrollTop || y + 90 > el.scrollTop + el.clientHeight ? Math.max(0, y - el.clientHeight / 2) : el.scrollTop;
    if (left !== el.scrollLeft || top !== el.scrollTop) el.scrollTo({ left, top, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }, [selected, lay, pz.zoom, pz.viewportRef, drawer, room]);

  return (
    <div className="canvas proc-canvas" data-ready="1">
      <div
        ref={pz.viewportRef}
        className="canvas-viewport"
        {...pz.handlers}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        onClick={(e) => {
          if (!(e.target as Element).closest(".proc-node, .proc-fold")) onSelect(null);
        }}
        role="region"
        aria-label={`Journey: ${process.name}`}
      >
        <div className="canvas-center" style={{ paddingRight: drawer }}>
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
                    <rect x={l.x} y={0} width={l.width} height={lay.height} />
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
                {lay.joins.map((j) => (
                  <circle key={`j-${j.to}`} className="proc-join" cx={j.x} cy={j.y} r={4.5} />
                ))}
                {lay.edges.map(({ id, tag }) =>
                  tag ? (
                    <g key={`l-${id}`} className={`proc-branch${pathEdges.has(id) ? " is-path" : ""}`} transform={`translate(${tag.x}, ${tag.y - tag.h / 2})`}>
                      <rect x={-tag.w / 2} y={0} width={tag.w} height={tag.h} rx={9} />
                      {tag.lines.map((line, i) => (
                        <text key={i} y={14 + i * 15} textAnchor="middle">
                          {line}
                        </text>
                      ))}
                    </g>
                  ) : null,
                )}
                {lay.nodes.map((n) => (
                  <g key={n.id} className={`proc-shape proc-${n.type}${selected === n.id ? " is-selected" : ""}${reached?.has(n.id) ? " is-lit" : ""}${onPath.has(n.id) ? "" : " is-off"}`}>
                    <path d={nodePath(n)} />
                  </g>
                ))}
              </svg>

              <div className={`proc-heads${scrollTop > 0 ? " is-stuck" : ""}`} style={{ width: lay.width, height: lay.headerHeight, transform: `translateY(${scrollTop / pz.zoom}px)` }}>
                {lay.lanes.map((l, i) => (
                  <div key={l.id} className={`proc-lane-head${i % 2 ? " is-odd" : ""}`} style={{ width: l.width }} title={plain && l.id === "system" ? "The app" : l.name}>
                    <KindIcon name={l.id === "system" ? "system" : l.kind === "external" ? "actor-external" : l.kind === "system" ? "scheduler" : "person"} size={16} />
                    <span>{plain && l.id === "system" ? "The app" : l.name}</span>
                  </div>
                ))}
              </div>

              {lay.nodes.map((n) => {
                const node = byId.get(n.id)!;
                const impl = plain ? 0 : node.implementedBy?.length ?? 0;
                return (
                  <button
                    key={n.id}
                    type="button"
                    className={`proc-node proc-node-${n.type}${selected === n.id ? " is-selected" : ""}`}
                    data-node={n.id}
                    style={{ left: n.x - n.w / 2, top: n.y - n.h / 2, width: n.w, height: n.h }}
                    onClick={() => onSelect(selected === n.id ? null : n.id)}
                    aria-pressed={selected === n.id}
                    aria-label={`${TYPE_NAME[n.type]}: ${n.label}${impl ? ". Linked to the code" : ""}`}
                    title={impl ? "Linked to the code: click, then open How it works" : undefined}
                  >
                    <span className="proc-node-label">{n.label}</span>
                    {impl ? <span className="proc-node-impl" aria-hidden="true" /> : null}
                  </button>
                );
              })}

              {showAll
                ? null
                : lay.folds.map((f) => (
                    <button
                      key={f.from}
                      type="button"
                      className={`proc-fold${f.open ? " is-open" : ""}${f.count ? "" : " is-other"}`}
                      style={{ left: f.x, top: f.y }}
                      aria-expanded={f.open}
                      onClick={() => {
                        if (f.open && selected && f.nodes.includes(selected)) onSelect(null);
                        setOpened((o) => {
                          const next = new Set(o);
                          if (f.open) next.delete(f.from);
                          else next.add(f.from);
                          return next;
                        });
                      }}
                    >
                      {f.open ? "Show less" : foldText(f)}
                    </button>
                  ))}
            </div>
          </div>
        </div>
      </div>
      {legend ? (
        <div className="seq-legend proc-legend" aria-label="Legend">
          <button type="button" className="icon-btn icon-btn-sm" onClick={() => setLegend(false)} aria-label="Hide the legend">
            ×
          </button>
          <span><svg width="26" height="8" aria-hidden="true"><line x1="1" y1="4" x2="25" y2="4" className="proc-key is-main" /></svg>the usual way</span>
          <span><svg width="26" height="8" aria-hidden="true"><line x1="1" y1="4" x2="25" y2="4" className="proc-key" /></svg>another way</span>
          <span><svg width="26" height="8" aria-hidden="true"><line x1="1" y1="4" x2="25" y2="4" className="proc-key is-back" /></svg>goes back to an earlier step</span>
          <span><svg width="12" height="12" aria-hidden="true"><circle cx="6" cy="6" r="4.5" className="proc-join" /></svg>ways come together</span>
        </div>
      ) : (
        <button type="button" className="btn arch-legend-show" onClick={() => setLegend(true)}>
          What do the lines mean?
        </button>
      )}
      <ZoomControls pz={pz} width={lay.width} height={lay.height} />
    </div>
  );
}

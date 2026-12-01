import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { connections, LAYER_LABELS } from "../../../src/shared/model";
import type { Layout } from "../../../src/shared/layout";
import type { FlowMap, MapFlow } from "../../../src/shared/schema";
import { prefersReducedMotion } from "../util";
import { FitIcon, MinusIcon, PlusIcon } from "./Icons";

interface Props {
  map: FlowMap;
  layout: Layout;
  flow: MapFlow | null;
  step: number;
  selectedModuleId: string | null;
  onSelectModule: (id: string) => void;
  /** Changes whenever the view should re-fit (new project or new map shape). */
  fitKey: string;
}

const MIN_ZOOM = 0.3;
const MAX_ZOOM = 2;
const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

function curve(ax: number, ay: number, bx: number, by: number, bend: number): string {
  const mx = (ax + bx) / 2;
  const my = (ay + by) / 2;
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy) || 1;
  // Bend perpendicular to the line so parallel connections do not overlap.
  const cx = mx - (dy / len) * len * bend;
  const cy = my + (dx / len) * len * bend;
  return `M ${ax} ${ay} Q ${cx} ${cy} ${bx} ${by}`;
}

export function MapCanvas({ map, layout, flow, step, selectedModuleId, onSelectModule, fitKey }: Props) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const sizerRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  const allEdges = useMemo(() => connections(map.flows), [map.flows]);
  const modulesInFlow = useMemo(() => new Set(flow?.steps.map((s) => s.module) ?? []), [flow]);
  const visited = useMemo(
    () => new Set(flow?.steps.slice(0, step + 1).map((s) => s.module) ?? []),
    [flow, step],
  );
  const flowEdges = useMemo(() => {
    if (!flow) return [];
    const out: Array<{ from: string; to: string; index: number; walked: boolean; current: boolean }> = [];
    for (let i = 1; i < flow.steps.length; i++) {
      const from = flow.steps[i - 1]!.module;
      const to = flow.steps[i]!.module;
      if (from === to) continue;
      out.push({ from, to, index: i, walked: i <= step, current: i === step });
    }
    return out;
  }, [flow, step]);

  const currentStep = flow?.steps[step];
  const currentNode = currentStep ? layout.nodes[currentStep.module] : undefined;

  // --- zoom ---------------------------------------------------------------
  const zoomAround = useCallback((next: number, clientX?: number, clientY?: number) => {
    const el = viewportRef.current;
    if (!el) return;
    const prev = zoomRef.current;
    const z = clampZoom(next);
    if (z === prev) return;
    const rect = el.getBoundingClientRect();
    const px = (clientX ?? rect.left + rect.width / 2) - rect.left;
    const py = (clientY ?? rect.top + rect.height / 2) - rect.top;
    const contentX = (el.scrollLeft + px) / prev;
    const contentY = (el.scrollTop + py) / prev;
    setZoom(z);
    requestAnimationFrame(() => {
      el.scrollLeft = contentX * z - px;
      el.scrollTop = contentY * z - py;
    });
  }, []);

  const fit = useCallback(() => {
    const el = viewportRef.current;
    if (!el) return;
    const z = clampZoom(Math.min((el.clientWidth - 32) / layout.width, (el.clientHeight - 32) / layout.height, 1.1));
    setZoom(z);
    requestAnimationFrame(() => {
      el.scrollLeft = Math.max(0, (layout.width * z - el.clientWidth) / 2);
      el.scrollTop = Math.max(0, (layout.height * z - el.clientHeight) / 2);
    });
  }, [layout.width, layout.height]);

  useLayoutEffect(() => {
    fit();
    // Only re-fit when the project or the map's shape changes, not on every edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoomAround(zoomRef.current * Math.exp(-e.deltaY * 0.0025), e.clientX, e.clientY);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomAround]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))) return;
      if (e.key === "+" || e.key === "=") zoomAround(zoomRef.current * 1.2);
      else if (e.key === "-" || e.key === "_") zoomAround(zoomRef.current / 1.2);
      else if (e.key === "0") fit();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoomAround, fit]);

  // Keep the current step's module in view while stepping.
  useEffect(() => {
    const el = viewportRef.current;
    if (!el || !currentNode) return;
    const z = zoomRef.current;
    // The map is centred when smaller than the viewport; include that offset.
    const offsetX = sizerRef.current?.offsetLeft ?? 0;
    const offsetY = sizerRef.current?.offsetTop ?? 0;
    const left = offsetX + currentNode.x * z;
    const top = offsetY + currentNode.y * z;
    const right = left + currentNode.w * z;
    const bottom = top + currentNode.h * z;
    const margin = 48;
    const outside =
      left < el.scrollLeft + margin ||
      top < el.scrollTop + margin ||
      right > el.scrollLeft + el.clientWidth - margin ||
      bottom > el.scrollTop + el.clientHeight - margin;
    if (outside) {
      el.scrollTo({
        left: offsetX + currentNode.cx * z - el.clientWidth / 2,
        top: offsetY + currentNode.cy * z - el.clientHeight / 2,
        behavior: prefersReducedMotion() ? "auto" : "smooth",
      });
    }
  }, [currentNode]);

  // --- drag to pan --------------------------------------------------------
  const drag = useRef<{ x: number; y: number; left: number; top: number; id: number } | null>(null);
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
    const el = viewportRef.current!;
    drag.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop, id: e.pointerId };
    el.setPointerCapture(e.pointerId);
    el.classList.add("is-panning");
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const el = viewportRef.current!;
    el.scrollLeft = d.left - (e.clientX - d.x);
    el.scrollTop = d.top - (e.clientY - d.y);
  };
  const endDrag = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id !== e.pointerId) return;
    drag.current = null;
    viewportRef.current?.classList.remove("is-panning");
  };

  const dimOthers = flow !== null;

  return (
    <div className="canvas">
      <div
        ref={viewportRef}
        className="canvas-viewport"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        aria-label="Module map"
        role="region"
      >
        <div className="canvas-center">
        <div ref={sizerRef} style={{ width: layout.width * zoom, height: layout.height * zoom }}>
          <div
            className="canvas-content"
            style={{ width: layout.width, height: layout.height, transform: `scale(${zoom})` }}
          >
            {layout.bands.map((band) => (
              <div
                key={band.layer}
                className={`band band-${band.layer}`}
                style={{ left: band.x, top: band.y, width: band.w, height: band.h }}
              >
                <span className="band-label">{LAYER_LABELS[band.layer]}</span>
              </div>
            ))}

            <svg className="edges" width={layout.width} height={layout.height} aria-hidden="true">
              <defs>
                <marker id="fd-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                  <path d="M 0 0 L 10 5 L 0 10 z" className="edge-arrow" />
                </marker>
              </defs>
              {allEdges.map(([a, b]) => {
                const na = layout.nodes[a];
                const nb = layout.nodes[b];
                if (!na || !nb) return null;
                return (
                  <path
                    key={`${a}|${b}`}
                    d={curve(na.cx, na.cy, nb.cx, nb.cy, 0.08)}
                    className={dimOthers ? "edge edge-dim" : "edge"}
                  />
                );
              })}
              {flowEdges.map((e) => {
                const na = layout.nodes[e.from];
                const nb = layout.nodes[e.to];
                if (!na || !nb) return null;
                // Stop the arrow at the target's border, not its centre.
                const dx = nb.cx - na.cx;
                const dy = nb.cy - na.cy;
                const tx = Math.abs(dx) > 0 ? (nb.w / 2 + 6) / Math.abs(dx) : Infinity;
                const ty = Math.abs(dy) > 0 ? (nb.h / 2 + 6) / Math.abs(dy) : Infinity;
                const t = Math.min(tx, ty, 0.5);
                return (
                  <path
                    key={`flow-${e.index}`}
                    d={curve(na.cx, na.cy, nb.cx - dx * t, nb.cy - dy * t, 0.08)}
                    className={`edge-flow${e.walked ? " is-walked" : ""}${e.current ? " is-current" : ""}`}
                    markerEnd={e.walked ? "url(#fd-arrow)" : undefined}
                  />
                );
              })}
            </svg>

            {map.modules.map((m) => {
              const n = layout.nodes[m.id];
              if (!n) return null;
              const isCurrent = currentStep?.module === m.id;
              const isSelected = selectedModuleId === m.id;
              const classes = [
                "node",
                `node-${m.layer}`,
                isCurrent && "is-current",
                isSelected && "is-selected",
                visited.has(m.id) && !isCurrent && "is-visited",
                dimOthers && !modulesInFlow.has(m.id) && "is-dim",
              ]
                .filter(Boolean)
                .join(" ");
              return (
                <button
                  key={m.id}
                  type="button"
                  className={classes}
                  style={{ left: n.x, top: n.y, width: n.w, height: n.h }}
                  onClick={() => onSelectModule(m.id)}
                  aria-pressed={isSelected}
                  title={m.summary}
                >
                  <span className="node-name">{m.name}</span>
                  {m.tech ? <span className="node-tech">{m.tech}</span> : null}
                </button>
              );
            })}

            {currentNode && currentStep ? (
              <div
                className="marker"
                style={{ transform: `translate(${currentNode.cx}px, ${currentNode.y - 14}px)` }}
                aria-hidden="true"
              >
                <span className="marker-dot">{step + 1}</span>
                {currentStep.payload ? <span className="marker-label">{currentStep.payload}</span> : null}
              </div>
            ) : null}
          </div>
        </div>
        </div>
      </div>

      <div className="zoom-controls" role="group" aria-label="Zoom">
        <button type="button" className="icon-btn" onClick={() => zoomAround(zoom / 1.2)} aria-label="Zoom out" title="Zoom out (-)">
          <MinusIcon />
        </button>
        <span className="zoom-value" aria-live="polite">
          {Math.round(zoom * 100)}%
        </span>
        <button type="button" className="icon-btn" onClick={() => zoomAround(zoom * 1.2)} aria-label="Zoom in" title="Zoom in (+)">
          <PlusIcon />
        </button>
        <button type="button" className="icon-btn" onClick={fit} aria-label="Fit to screen" title="Fit to screen (0)">
          <FitIcon />
        </button>
      </div>
    </div>
  );
}

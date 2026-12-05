import { useEffect, useMemo, useState } from "react";
import { architectureGraph, traceEdgesL1 } from "../../../src/shared/arch";
import type { ArchLayout } from "../../../src/shared/arch-layout";
import type { FlowMap } from "../../../src/shared/schema";
import { tone } from "../arch/ArchitectureView";
import { layout as runLayout } from "../arch/elk";

interface Props {
  map: FlowMap;
  traceId: string;
  step: number | null;
  onOpen: () => void;
}

const WIDTH = 292;

/** A small containers-level map with the trace's path drawn on it and numbered. */
export function MiniArch({ map, traceId, step, onOpen }: Props) {
  const graph = useMemo(() => architectureGraph(map, 1), [map]);
  const path = useMemo(() => traceEdgesL1(map, traceId), [map, traceId]);
  const [lay, setLay] = useState<ArchLayout | null>(null);

  useEffect(() => {
    let live = true;
    runLayout(graph)
      .then((l) => live && setLay(l))
      .catch(() => live && setLay(null));
    return () => {
      live = false;
    };
  }, [graph]);

  if (!lay) return <div className="mini-arch is-loading" aria-hidden="true" />;
  const s = WIDTH / lay.width;
  const current = step ? path.stepEdge.get(step) : undefined;
  const routes = [...lay.routes].sort((a, b) => Number(path.edges.has(a.id)) - Number(path.edges.has(b.id)) || Number(a.id === current) - Number(b.id === current));

  return (
    <button type="button" className="mini-arch" onClick={onOpen} title="Show this trace on the architecture map (A)" >
      <span className="sr-only">Show this trace on the architecture map. </span>
      <svg aria-hidden="true" width={WIDTH} height={lay.height * s} viewBox={`0 0 ${lay.width} ${lay.height}`}>
        {lay.boxes.map((b) => {
          const on = path.nodes.has(b.id);
          return (
            <rect
              key={b.id}
              x={b.x}
              y={b.y}
              width={b.w}
              height={b.h}
              rx={b.node.group ? 14 : 8}
              className={`mini-box tone-${tone(b.node)}${b.node.group ? " is-group" : ""}${on ? " is-on" : ""}`}
            />
          );
        })}
        {routes.map((r) => {
          const steps = path.edges.get(r.id);
          return (
            <polyline
              key={r.id}
              points={r.points.map((p) => `${p.x},${p.y}`).join(" ")}
              className={`mini-edge${steps ? " is-on" : ""}${r.id === current ? " is-current" : ""}`}
            />
          );
        })}
        {routes
          .filter((r) => path.edges.has(r.id))
          .map((r) => {
            const pts = r.points;
            const mid = pts[Math.floor((pts.length - 1) / 2)]!;
            const nxt = pts[Math.floor((pts.length - 1) / 2) + 1] ?? mid;
            const label = path.edges.get(r.id)!.join(",");
            const w = Math.max(30, label.length * 13 + 18);
            return (
              <g key={`n-${r.id}`} className={`mini-num${r.id === current ? " is-current" : ""}`} transform={`translate(${(mid.x + nxt.x) / 2}, ${(mid.y + nxt.y) / 2})`}>
                <rect x={-w / 2} y={-15} width={w} height={30} rx={15} />
                <text y={8} textAnchor="middle">
                  {label}
                </text>
              </g>
            );
          })}
      </svg>
      <span className="mini-arch-caption">Containers · numbers are steps</span>
    </button>
  );
}

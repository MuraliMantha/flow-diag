import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type { FlowMap, Trace } from "../../../src/shared/schema";
import { sequenceLayout, type SeqRow } from "../../../src/shared/sequence";
import { edgeFamily, tone } from "../arch/ArchitectureView";
import { iconKey, KindIcon } from "../arch/KindIcon";
import { usePanZoom, useZoomKeys } from "../arch/usePanZoom";
import { useDrawerWidth } from "../components/Workspace";
import { ZoomControls } from "../components/ZoomControls";
import { prefersReducedMotion } from "../util";

interface Props {
  map: FlowMap;
  trace: Trace;
  /** Selected step, 1-based. */
  step: number | null;
  /** Steps to mark (the ones a business step is implemented by). */
  highlight: number[];
  onStep: (n: number | null) => void;
  fitKey: string;
}


export function TraceView({ map, trace, step, highlight, onStep, fitKey }: Props) {
  const pz = usePanZoom();
  const { open, refit, room } = pz;
  const lay = useMemo(() => sequenceLayout(map, trace, room ? room - 16 : undefined), [map, trace, room]);
  const drawer = useDrawerWidth();
  const [legendOpen, setLegendOpen] = useState(false);
  const fitted = useRef<string | null>(null);
  const [scroll, setScroll] = useState({ left: 0, top: 0 });
  const marked = useMemo(() => new Set(highlight), [highlight]);

  useLayoutEffect(() => {
    if (fitted.current !== fitKey) {
      fitted.current = fitKey;
      open(lay.width, lay.height);
    } else refit(lay.width, lay.height);
  }, [fitKey, lay, open, refit]);
  useZoomKeys(pz, lay.width, lay.height);

  // Keep the selected step (or the first marked one) on screen.
  const target = step ?? (highlight.length ? Math.min(...highlight) : null);
  useEffect(() => {
    const el = pz.viewportRef.current;
    if (!el || target === null) return;
    const top = (lay.stepTop[target] ?? 0) * pz.zoom;
    const bottom = top + 90 * pz.zoom;
    const head = lay.headerHeight - 12 + 16;
    if (top - head < el.scrollTop || bottom > el.scrollTop + el.clientHeight) {
      el.scrollTo({ top: Math.max(0, top - head - 40), behavior: prefersReducedMotion() ? "auto" : "smooth" });
    }
  }, [target, lay, pz.zoom, pz.viewportRef]);

  // Rows that belong to each step (its arrow and its return), for the marked bands.
  const bands = useMemo(() => {
    const out: Array<{ n: number; y0: number; y1: number }> = [];
    for (const n of marked) {
      const rows = lay.rows.filter((r): r is Exclude<SeqRow, { type: "break" }> => r.type !== "break" && r.n === n);
      if (!rows.length) continue;
      out.push({ n, y0: Math.min(...rows.map((r) => (r.type === "step" ? r.top - 4 : r.y - 34))), y1: Math.max(...rows.map((r) => r.y)) + 12 });
    }
    return out;
  }, [lay, marked]);

  const headH = lay.headerHeight - 12;
  const steps = trace.steps;
  const showSticky = scroll.top > (headH + 12) * pz.zoom;

  return (
    <div className="canvas seq-canvas" data-ready="1">
      <div
        ref={pz.viewportRef}
        className="canvas-viewport"
        {...pz.handlers}
        onScroll={(e) => setScroll({ left: e.currentTarget.scrollLeft, top: e.currentTarget.scrollTop })}
        onClick={(e) => {
          if (!(e.target as Element).closest(".seq-step, .seq-head")) onStep(null);
        }}
        role="region"
        aria-label={`How it works in code: ${trace.name}`}
      >
        <div className="canvas-center" style={{ paddingRight: drawer }}>
          <div style={{ width: lay.width * pz.zoom, height: lay.height * pz.zoom }}>
            <div className="canvas-content seq-content" style={{ width: lay.width, height: lay.height, transform: `scale(${pz.zoom})` }}>
              <svg className="seq-svg" width={lay.width} height={lay.height}>
                <defs>
                  <marker id="seq-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="9" markerHeight="9" orient="auto-start-reverse">
                    <path d="M 0 0 L 10 5 L 0 10 z" className="seq-arrowhead" />
                  </marker>
                  <marker id="seq-arrow-on" viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" orient="auto-start-reverse">
                    <path d="M 0 0 L 10 5 L 0 10 z" className="seq-arrowhead-on" />
                  </marker>
                  <marker id="seq-open" viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="9" markerHeight="9" orient="auto-start-reverse">
                    <path d="M 0 0 L 10 5 L 0 10" className="seq-arrowhead-open" />
                  </marker>
                  <pattern id="seq-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                    <line x1="0" y1="0" x2="0" y2="6" className="seq-hatch-line" />
                  </pattern>
                </defs>

                {lay.boundary ? (
                  <g className="seq-boundary">
                    <rect x={lay.boundary.x0} y={4} width={lay.boundary.x1 - lay.boundary.x0} height={lay.height - 10} rx={12} />
                    <text x={lay.boundary.x0 + 12} y={lay.height - 14}>
                      {map.project.name}
                    </text>
                  </g>
                ) : null}

                {bands.map((b) => (
                  <rect key={`band-${b.n}`} className="seq-band" x={8} y={b.y0} width={lay.width - 16} height={b.y1 - b.y0} rx={8} />
                ))}

                {lay.participants.map((p) => (
                  <line key={`life-${p.id}`} className="seq-lifeline" x1={p.x} y1={headH + 10} x2={p.x} y2={lay.height - 30} />
                ))}

                {lay.frames.map((f, i) => (
                  <g key={`frame-${i}`} className="seq-frame">
                    <rect x={f.x0} y={f.y0} width={f.x1 - f.x0} height={f.y1 - f.y0} rx={6} />
                    <path d={`M ${f.x0} ${f.y0 + 5 + f.lines.length * 15} H ${f.x0 + Math.min(f.x1 - f.x0 - 8, Math.max(...f.lines.map((l) => l.length)) * 6.6 + 14)} l 8 -8 V ${f.y0}`} />
                    <Lines lines={f.lines} x={f.x0 + 8} y={f.y0 + 14 + (f.lines.length - 1) * 15} />
                  </g>
                ))}

                {lay.rows.map((r) => {
                  if (r.type === "break") {
                    return (
                      <g key={`break-${r.before}`} className="seq-break">
                        <line x1={16} y1={r.y} x2={lay.width - 16} y2={r.y} />
                        <rect x={lay.width / 2 - 52} y={r.y - 10} width={104} height={20} rx={10} />
                        <text x={lay.width / 2} y={r.y + 4} textAnchor="middle">
                          ⋯ later ⋯
                        </text>
                      </g>
                    );
                  }
                  const s = steps[r.n - 1]!;
                  const on = step === r.n;
                  if (r.type === "return") {
                    const left = Math.min(r.x1, r.x2);
                    return (
                      <g key={`ret-${r.n}`} className={`seq-return${on ? " is-on" : ""}`}>
                        <line x1={r.x1} y1={r.y} x2={r.x2 + (r.x2 > r.x1 ? -2 : 2)} y2={r.y} markerEnd="url(#seq-open)" />
                        <Lines lines={r.lines} x={left + Math.abs(r.x2 - r.x1) / 2} y={r.y - 6} anchor="middle" />
                      </g>
                    );
                  }
                  const fam = edgeFamily(r.kind);
                  const cls = `seq-step fam-${fam}${r.async ? " is-async" : ""}${r.likely ? " is-likely" : ""}${on ? " is-on" : ""}${marked.has(r.n) ? " is-marked" : ""}`;
                  const marker = on ? "url(#seq-arrow-on)" : r.async ? "url(#seq-open)" : "url(#seq-arrow)";
                  const select = () => onStep(on ? null : r.n);
                  const a11y = {
                    role: "button",
                    tabIndex: 0,
                    "aria-pressed": on,
                    "aria-label": `Step ${r.n}: ${s.label}, ${r.kind}${r.async ? ", async" : ""}${r.likely ? ", likely" : ""}`,
                    onClick: select,
                    onKeyDown: (e: ReactKeyboardEvent) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        select();
                      }
                    },
                  } as const;
                  if (r.self) {
                    const x = r.x1;
                    const y0 = r.y - 30;
                    return (
                      <g key={`step-${r.n}`} className={cls} data-step={r.n} data-no-pan {...a11y}>
                        <title>{`${r.n}. ${s.label}`}</title>
                        <rect className="seq-hit" x={x - 14} y={y0 - 22} width={lay.colWidth / 2 + 40} height={Math.max(60, r.ty - y0 + 30)} />
                        <path className="seq-line" d={`M ${x} ${y0} H ${x + 40} V ${r.y} H ${x + 3}`} markerEnd={marker} />
                        <circle className="seq-num" cx={x - 16} cy={y0} r={10} />
                        <text className="seq-num-text" x={x - 16} y={y0 + 4} textAnchor="middle">
                          {r.n}
                        </text>
                        <StepText r={r} />
                        {r.likely ? <Badge x={x + 48} y={r.ty + 6} /> : null}
                      </g>
                    );
                  }
                  const right = r.x2 > r.x1;
                  const left = Math.min(r.x1, r.x2);
                  const span = Math.abs(r.x2 - r.x1);
                  return (
                    <g key={`step-${r.n}`} className={cls} data-step={r.n} data-no-pan {...a11y}>
                      <title>{`${r.n}. ${s.label}${s.condition ? ` [only when ${s.condition}]` : ""}`}</title>
                      <rect className="seq-hit" x={left} y={r.top - 2} width={span} height={r.y - r.top + 12} />
                      {r.likely ? <rect className="seq-likely-band" x={left + 4} y={r.y - 4} width={span - 8} height={8} rx={3} /> : null}
                      <line className="seq-line" x1={r.x1} y1={r.y} x2={r.x2 + (right ? -2 : 2)} y2={r.y} markerEnd={marker} />
                      <circle className="seq-num" cx={r.x1 + (right ? 16 : -16)} cy={r.y - 16} r={10} />
                      <text className="seq-num-text" x={r.x1 + (right ? 16 : -16)} y={r.y - 12} textAnchor="middle">
                        {r.n}
                      </text>
                      <StepText r={r} />
                      {r.likely ? <Badge x={left + span / 2 - 22} y={r.y + 6} /> : null}
                    </g>
                  );
                })}
              </svg>

              {lay.participants.map((p) => (
                <ParticipantHead key={p.id} p={p} width={lay.colWidth - 16} height={headH} icon={lay.icons} />
              ))}
            </div>
          </div>
        </div>
      </div>

      {showSticky ? (
        <div className="seq-sticky" aria-hidden="true" style={{ height: 14 + 15 * Math.max(...lay.participants.map((p) => p.lines.length)) }}>
          <div style={{ transform: `translateX(${-scroll.left}px)`, width: lay.width * pz.zoom, position: "relative", height: "100%" }}>
            {lay.participants.map((p) => (
              <span
                key={p.id}
                className={`seq-sticky-name tone-text-${tone({ type: p.type === "unknown" ? "module" : p.type, kind: p.kind, external: p.external })}`}
                style={{ left: p.x * pz.zoom, fontSize: Math.max(11, 12 * Math.min(1, pz.zoom)) }}
              >
                {p.lines.map((l) => (
                  <span key={l}>{l}</span>
                ))}
              </span>
            ))}
          </div>
        </div>
      ) : null}

      {legendOpen ? null : (
        <button type="button" className="btn arch-legend-show" onClick={() => setLegendOpen(true)}>
          What do the lines mean?
        </button>
      )}
      <div className="seq-legend" aria-label="Legend" hidden={!legendOpen}>
        <button type="button" className="icon-btn icon-btn-sm" onClick={() => setLegendOpen(false)} aria-label="Hide the legend">
          ×
        </button>
        <span><svg width="26" height="8" aria-hidden="true"><line x1="1" y1="4" x2="25" y2="4" className="seq-key seq-key-sync" /></svg>asks and waits</span>
        <span><svg width="26" height="8" aria-hidden="true"><line x1="1" y1="4" x2="25" y2="4" className="seq-key seq-key-async" /></svg>hands over, does not wait</span>
        <span><svg width="26" height="8" aria-hidden="true"><line x1="1" y1="4" x2="25" y2="4" className="seq-key seq-key-return" /></svg>answer</span>
        <span><span className="seq-badge-key">likely</span> not confirmed in code</span>
      </div>

      <ZoomControls pz={pz} width={lay.width} height={lay.height} />
    </div>
  );
}

/** Wrapped text that ends at `y` (the last line's baseline). Hidden from screen readers: the step itself has the full label. */
function Lines({ lines, x, y, anchor, className, gap = 15 }: { lines: string[]; x: number; y: number; anchor?: "middle"; className?: string; gap?: number }) {
  return (
    <text className={className} aria-hidden="true" textAnchor={anchor}>
      {lines.map((l, i) => (
        <tspan key={i} x={x} y={y - (lines.length - 1 - i) * gap}>
          {l}
        </tspan>
      ))}
    </text>
  );
}

/** The plain sentence, and the code name under it. */
function StepText({ r }: { r: Extract<SeqRow, { type: "step" }> }) {
  const under = r.code.length * 14 + (r.code.length ? 2 : 0);
  return (
    <>
      <Lines className={`seq-label${r.code.length ? " is-plain" : ""}`} lines={r.lines} x={r.tx} y={r.ty - under} {...(r.self ? {} : { anchor: "middle" as const })} />
      {r.code.length ? <Lines className="seq-code" lines={r.code} x={r.tx} y={r.ty} gap={14} {...(r.self ? {} : { anchor: "middle" as const })} /> : null}
    </>
  );
}

function Badge({ x, y }: { x: number; y: number }) {
  return (
    <g className="seq-badge" transform={`translate(${x}, ${y})`}>
      <rect width={44} height={16} rx={8} />
      <text x={22} y={12} textAnchor="middle">
        likely
      </text>
    </g>
  );
}

function ParticipantHead({ p, width, height, icon }: { p: ReturnType<typeof sequenceLayout>["participants"][number]; width: number; height: number; icon: boolean }) {
  const t = tone({ type: p.type === "unknown" ? "module" : p.type, kind: p.kind, external: p.external });
  return (
    <div className={`seq-head arch-node tone-${t}${p.type === "actor" ? " is-actor" : ""}`} style={{ left: p.x - width / 2, top: 6, width, height }} title={p.sub ? `${p.name} · ${p.sub}` : p.name}>
      {icon ? (
        <span className="arch-node-icon">
          <KindIcon name={iconKey(p.type === "unknown" ? "container" : p.type, p.kind)} />
        </span>
      ) : null}
      <span className="arch-node-text">
        <span className="arch-node-name">{p.name}</span>
        {p.sub ? <span className="arch-node-sub">{p.sub}</span> : null}
      </span>
    </div>
  );
}

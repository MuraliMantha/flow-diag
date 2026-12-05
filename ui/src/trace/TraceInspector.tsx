import { useMemo } from "react";
import type { FlowMap, Trace } from "../../../src/shared/schema";
import { businessStepsFor } from "../../../src/shared/sequence";
import { processesUsingTrace } from "../../../src/shared/swimlane";
import { edgeFamily } from "../arch/ArchitectureView";
import { CodeRef } from "../components/CodeRef";
import { MiniArch } from "./MiniArch";

interface Props {
  map: FlowMap;
  root: string;
  trace: Trace;
  step: number | null;
  onStep: (n: number) => void;
  onShowArchitecture: () => void;
  onOpenProcess: (processId: string, nodeId?: string) => void;
}

function nameOf(map: FlowMap, id: string): string {
  return map.actors.find((a) => a.id === id)?.name ?? map.containers.find((c) => c.id === id)?.name ?? map.modules.find((m) => m.id === id)?.name ?? id;
}

export function TraceInspector({ map, root, trace, step, onStep, onShowArchitecture, onOpenProcess }: Props) {
  const s = step ? trace.steps[step - 1] : undefined;
  const business = useMemo(() => (step ? businessStepsFor(map, trace.id, step) : []), [map, trace.id, step]);
  const processes = useMemo(() => processesUsingTrace(map, trace.id), [map, trace.id]);
  const likely = trace.steps.filter((x) => x.confidence === "likely").length;

  return (
    <aside className="inspector" aria-label="Details">
      {s && step ? (
        <section className="panel">
          <p className="eyebrow">
            Step {step} of {trace.steps.length} · <span className={`fam-text-${edgeFamily(s.kind)}`}>{s.kind}</span>
            {s.async ? " · async" : ""}
          </p>
          <h2 className="panel-title">{s.label}</h2>
          <p className="muted">
            {nameOf(map, s.from)} → {nameOf(map, s.to)}
          </p>
          <p className="body">{s.action}</p>
          {s.condition ? <p className="body seq-guard">Only when {s.condition}</p> : null}
          {s.returns ? <p className="body muted">Answers: {s.returns}</p> : null}
          <p className={`confidence confidence-${s.confidence}`}>
            {s.confidence === "verified" ? "Verified in the code" : "Likely: not confirmed in the code"}
          </p>
          {s.code?.length ? (
            <>
              <h3 className="subhead">Code</h3>
              <ul className="code-list">
                {s.code.map((c) => (
                  <CodeRef key={c} root={root} value={c} />
                ))}
              </ul>
            </>
          ) : null}
          {business.length ? (
            <>
              <h3 className="subhead">Business step</h3>
              <div className="chips">
                {business.map((b) => (
                  <button key={`${b.process}:${b.node}`} type="button" className="chip" onClick={() => onOpenProcess(b.process, b.node)} title={`Open "${b.processName}" (P)`}>
                    {b.label}
                    <span className="muted small"> · {b.processName}</span>
                  </button>
                ))}
              </div>
            </>
          ) : null}
        </section>
      ) : null}

      <section className="panel">
        {!s ? (
          <>
            <p className="eyebrow">Trace · {trace.area}</p>
            <h2 className="panel-title">{trace.name}</h2>
            {trace.entry ? (
              <p className="muted mono small">
                {trace.entry.kind} · {trace.entry.name}
              </p>
            ) : null}
            <p className="body muted">
              {trace.steps.length} steps{likely ? `, ${likely} likely` : ""}. Click an arrow or press → to step through.
            </p>
          </>
        ) : null}
        <h3 className="subhead">On the architecture map</h3>
        <MiniArch map={map} traceId={trace.id} step={step} onOpen={onShowArchitecture} />
        {processes.length ? (
          <>
            <h3 className="subhead">
              Business processes <span className="count">{processes.length}</span>
            </h3>
            <div className="chips">
              {processes.map((p) => (
                <button key={p.id} type="button" className="chip" onClick={() => onOpenProcess(p.id)}>
                  {p.name}
                </button>
              ))}
            </div>
          </>
        ) : null}
        {!s ? (
          <>
            <h3 className="subhead">Steps</h3>
            <ol className="step-list">
              {trace.steps.map((x, i) => (
                <li key={i}>
                  <button type="button" className={`step-item${x.confidence === "likely" ? " is-likely" : ""}`} onClick={() => onStep(i + 1)}>
                    <span className="step-num">{i + 1}</span>
                    <span className="step-text">{x.label}</span>
                    <span className={`edge-kind fam-dot-${x.kind}`}>{x.kind}</span>
                  </button>
                </li>
              ))}
            </ol>
          </>
        ) : null}
        {trace.covers.length ? (
          <>
            <h3 className="subhead">
              Covers <span className="count">{trace.covers.length}</span>
            </h3>
            <ul className="entry-list">
              {trace.covers.map((c) => (
                <li key={`${c.kind}:${c.name}`}>
                  <span className="entry-kind">{c.kind}</span>
                  <code>{c.name}</code>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </section>
      <section className="panel panel-hint">
        <ul className="shortcut-list">
          <li><kbd>←</kbd> <kbd>→</kbd> step, <kbd>Space</kbd> play</li>
          <li><kbd>A</kbd> show on the architecture map</li>
          <li><kbd>P</kbd> open the business process</li>
          <li><kbd>Esc</kbd> clear the step</li>
        </ul>
      </section>
    </aside>
  );
}

import { useMemo } from "react";
import type { FlowMap, Trace } from "../../../src/shared/schema";
import { businessStepsFor } from "../../../src/shared/sequence";
import { processesUsingTrace } from "../../../src/shared/swimlane";
import { edgeFamily } from "../arch/ArchitectureView";
import { CodeRef } from "../components/CodeRef";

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

/** The running parts a code path goes through, each once, in order. */
function runsIn(map: FlowMap, trace: Trace): string[] {
  const out: string[] = [];
  for (const s of trace.steps)
    for (const id of [s.from, s.to]) {
      const c = map.modules.find((m) => m.id === id)?.container ?? id;
      const name = map.containers.find((x) => x.id === c)?.name;
      if (name && !out.includes(name)) out.push(name);
    }
  return out;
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
            {s.async ? " · does not wait" : ""}
          </p>
          <h2 className="panel-title">{s.plain ?? s.label}</h2>
          {s.plain ? <p className="muted mono small">{s.label}</p> : null}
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
                  <CodeRef key={c} root={root} value={c} preview />
                ))}
              </ul>
            </>
          ) : null}
          {business.length ? (
            <>
              <h3 className="subhead">Step in the journey</h3>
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
            <p className="eyebrow">How it works in code · {map.domains.find((d) => d.id === trace.area)?.name ?? trace.area}</p>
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
        <h3 className="subhead">Runs in</h3>
        <p className="body runs-in">{runsIn(map, trace).join(" → ")}</p>
        <button type="button" className="link-btn" onClick={onShowArchitecture}>
          Show it on the architecture picture
        </button>
        {processes.length ? (
          <>
            <h3 className="subhead">
              Journeys <span className="count">{processes.length}</span>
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
            <details className="fold">
              <summary>All steps <span className="count">{trace.steps.length}</span></summary>
            <ol className="step-list">
              {trace.steps.map((x, i) => (
                <li key={i}>
                  <button type="button" className={`step-item${x.confidence === "likely" ? " is-likely" : ""}`} onClick={() => onStep(i + 1)}>
                    <span className="step-num">{i + 1}</span>
                    <span className="step-text">{x.plain ?? x.label}</span>
                    <span className={`edge-kind fam-dot-${x.kind}`}>{x.kind}</span>
                  </button>
                </li>
              ))}
            </ol>
            </details>
          </>
        ) : null}
        {trace.covers.length ? (
          <>
            <h3 className="subhead">
              Entry points it explains <span className="count">{trace.covers.length}</span>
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
          <li><kbd>A</kbd> show on the architecture picture</li>
          <li><kbd>P</kbd> open the journey</li>
          <li><kbd>Esc</kbd> clear the step</li>
        </ul>
      </section>
    </aside>
  );
}

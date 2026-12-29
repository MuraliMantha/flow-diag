import { useState } from "react";
import { changeBrief } from "../../../src/shared/explain";
import type { FlowMap, Process } from "../../../src/shared/schema";
import { nextOf } from "../../../src/shared/swimlane";

interface Props {
  map: FlowMap;
  process: Process;
  selected: string | null;
  picks: Record<string, string>;
  onSelect: (id: string) => void;
  onPick: (decision: string, to: string) => void;
  onOpenTrace: (traceId: string, steps: number[]) => void;
}

const TRIGGER: Record<string, string> = {
  "user-action": "",
  schedule: "On a schedule",
  webhook: "An outside system calls in",
  event: "An event happens",
  command: "Someone runs a command",
};

const laneName = (map: FlowMap, id: string | undefined) => (!id ? "" : id === "system" ? "System" : map.actors.find((a) => a.id === id)?.name ?? id);

export function ProcessInspector({ map, process, selected, picks, onSelect, onPick, onOpenTrace }: Props) {
  const node = selected ? process.nodes.find((n) => n.id === selected) ?? null : null;
  const traceById = new Map(map.traces.map((t) => [t.id, t]));

  if (node) {
    const ways = nextOf(node);
    return (
      <aside className="inspector" aria-label="Details">
        <section className="panel">
          <p className="eyebrow">
            {node.type === "decision" ? "Decision" : node.type === "failure" ? "Failure" : node.type === "end" ? "Outcome" : node.type === "start" ? "Start" : node.type === "wait" ? "Wait" : "Step"}
            {node.actor ? ` · ${laneName(map, node.actor)}` : ""}
          </p>
          <h2 className="panel-title">{node.label}</h2>
          {node.sla ? <p className="muted">Time limit: {node.sla}</p> : null}
          {node.type === "decision" && ways.length ? (
            <>
              <h3 className="subhead">Which way?</h3>
              <div className="chips">
                {ways.map((w) => (
                  <button
                    key={w.to}
                    type="button"
                    className={`chip${(picks[node.id] ?? ways[0]!.to) === w.to ? " is-active" : ""}`}
                    onClick={() => onPick(node.id, w.to)}
                    aria-pressed={(picks[node.id] ?? ways[0]!.to) === w.to}
                  >
                    {w.when ?? w.to} → {process.nodes.find((n) => n.id === w.to)?.label ?? w.to}
                  </button>
                ))}
              </div>
            </>
          ) : null}
        </section>

        <section className="panel">
          <h3 className="subhead">How it works</h3>
          {node.implementedBy?.length ? (
            node.implementedBy.map((ib) => {
              const t = traceById.get(ib.trace);
              const steps = ib.steps?.length ? ib.steps : t ? t.steps.map((_, i) => i + 1) : [];
              return (
                <div key={ib.trace} className="impl">
                  <p className="impl-trace">{t?.name ?? ib.trace}</p>
                  <ol className="step-list">
                    {steps.map((n) => (
                      <li key={n} className="impl-step">
                        <span className="step-num">{n}</span>
                        <span className="step-text">{t?.steps[n - 1]?.label ?? "?"}</span>
                      </li>
                    ))}
                  </ol>
                  <button type="button" className="btn btn-quiet impl-open" onClick={() => onOpenTrace(ib.trace, steps)}>
                    See the code for {steps.length === 1 ? "this step" : "these steps"} ›
                  </button>
                </div>
              );
            })
          ) : (
            <p className="body muted">{node.type === "start" || node.type === "end" ? "This is where the journey " + (node.type === "start" ? "starts" : "ends") + "; the steps around it show the code." : `No code is linked to this ${node.type === "decision" ? "decision" : node.type === "failure" ? "failure" : "step"} yet. Ask your agent to link it.`}</p>
          )}
        </section>
      </aside>
    );
  }

  return (
    <aside className="inspector" aria-label="Details">
      <section className="panel">
        <p className="eyebrow">Journey · {map.domains.find((d) => d.id === process.area)?.name ?? process.area}</p>
        <h2 className="panel-title">{process.name}</h2>
        {process.summary ? <p className="body">{process.summary}</p> : null}
        <dl className="proc-facts">
          <div>
            <dt>Started by</dt>
            <dd>{laneName(map, process.actor)}</dd>
          </div>
          <div>
            <dt>Starts when</dt>
            <dd>
              {process.trigger.description}
              {TRIGGER[process.trigger.kind] ? <span className="muted small"> {TRIGGER[process.trigger.kind]}.</span> : null}
            </dd>
          </div>
          <div>
            <dt>Ends with</dt>
            <dd>{process.outcome}</dd>
          </div>
        </dl>
        {process.rules?.length ? (
          <>
            <h3 className="subhead">Rules</h3>
            <ul className="rule-list">
              {process.rules.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </>
        ) : null}
        <BeforeChange map={map} process={process} />
        <details className="fold">
          <summary>All steps <span className="count">{process.nodes.length}</span></summary>
        <ol className="step-list">
          {process.nodes.map((n, i) => (
            <li key={n.id}>
              <button type="button" className="step-item" onClick={() => onSelect(n.id)}>
                <span className="step-num">{i + 1}</span>
                <span className="step-text">{n.label}</span>
              </button>
            </li>
          ))}
        </ol>
        </details>
      </section>
      <section className="panel panel-hint">
        <ul className="shortcut-list">
          <li>Click a step to see how it works</li>
          <li><kbd>←</kbd> <kbd>→</kbd> walk the path, <kbd>Space</kbd> play</li>
          <li>Pick a branch at a decision to play it</li>
          <li><kbd>Esc</kbd> clear</li>
        </ul>
      </section>
    </aside>
  );
}

/** The rules, files and failure cases of a journey, to paste into any agent. */
function BeforeChange({ map, process }: { map: FlowMap; process: Process }) {
  const [note, setNote] = useState("");
  const brief = changeBrief(map, process);
  return (
    <details className="fold before-change">
      <summary>Before you change this</summary>
      <p className="body muted">The rules, files and failure cases of this journey. Paste it into your agent before you ask for a change.</p>
      <button
        type="button"
        className="btn"
        onClick={() =>
          void navigator.clipboard.writeText(brief).then(
            () => setNote("Copied"),
            () => setNote("Could not copy. Select the text below."),
          )
        }
      >
        Copy
      </button>{" "}
      <span role="status" className="muted small">
        {note}
      </span>
      <pre className="before-text" tabIndex={0}>{brief}</pre>
    </details>
  );
}

import { useEffect, useMemo, useRef } from "react";
import { failuresAt, readSteps, type ReadWay } from "../../../src/shared/read";
import type { FlowMap, Process, ProcessNode } from "../../../src/shared/schema";
import { prefersReducedMotion } from "../util";

interface Props {
  /** The simplified map. */
  map: FlowMap;
  process: Process;
  selected: string | null;
  onSelect: (id: string | null) => void;
  /** Missing on a shared page: there is nothing technical to open. */
  onTechnical?: () => void;
}

const ENDS: Record<string, string> = { failure: "It stops here", end: "Done" };

/** A journey to read: 1, 2, 3, with what happens otherwise under the step where it is decided. */
export function SimpleJourney({ map, process, selected, onSelect, onTechnical }: Props) {
  const steps = useMemo(() => readSteps(process), [process]);
  const actor = (id: string | undefined) => (!id ? "" : id === "system" ? "The app" : map.actors.find((a) => a.id === id)?.name ?? "The app");
  const traces = useMemo(() => new Map(map.traces.map((t) => [t.id, t])), [map]);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!selected) return;
    box.current?.querySelector(".is-selected")?.scrollIntoView({ block: "nearest", behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }, [selected]);

  const card = (node: ProcessNode) => {
    const behind = [...new Set((node.implementedBy ?? []).flatMap((i) => (i.steps ?? []).map((n) => traces.get(i.trace)?.steps[n - 1]?.label ?? "")).filter(Boolean))];
    const wrong = failuresAt(process, node.id);
    return (
      <div className="read-card">
        {node.detail ? <p>{node.detail}</p> : null}
        {node.sla ? <p>Time limit: {node.sla}</p> : null}
        {node.why ? (
          <>
            <h3>Why</h3>
            <p>{node.why}</p>
          </>
        ) : null}
        {behind.length ? (
          <>
            <h3>Behind the scenes</h3>
            <ol>
              {behind.slice(0, 6).map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ol>
          </>
        ) : null}
        {wrong.length ? (
          <>
            <h3>What can go wrong</h3>
            <ul>
              {wrong.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </>
        ) : null}
        {!node.detail && !node.why && !behind.length && !wrong.length ? <p>{node.type === "start" ? "The journey starts here." : node.type === "end" ? "The journey ends here." : "Nothing more is written about this step yet."}</p> : null}
        {onTechnical ? (
          <button type="button" className="link-btn" onClick={onTechnical}>
            See the technical details
          </button>
        ) : null}
      </div>
    );
  };

  const item = (node: ProcessNode, extra?: string) => (
    <button type="button" className="read-step" aria-expanded={selected === node.id} onClick={() => onSelect(selected === node.id ? null : node.id)}>
      <span className="read-label">{node.label}</span>
      {extra ? <span className="read-extra">{extra}</span> : null}
    </button>
  );

  const way = (w: ReadWay, key: string) => (
    <div key={key} className={`read-way${w.ends.how === "stops" ? " is-stop" : ""}`}>
      <p className="read-when">If: {w.when || "otherwise"}</p>
      <ul>
        {w.steps.map((n, i) => (
          <li key={`${n.id}:${i}`} className={`${selected === n.id ? "is-selected" : ""}${n.type === "failure" ? " is-failure" : ""}`}>
            {item(n, ENDS[n.type])}
            {selected === n.id ? card(n) : null}
          </li>
        ))}
        {w.ends.how === "joins" ? <li className="read-jump">then on to step {w.ends.n}</li> : null}
        {w.ends.how === "back" ? <li className="read-jump">then back to step {w.ends.n}</li> : null}
      </ul>
      {w.ends.how === "asks" ? w.ends.ways.map((x, i) => way(x, `${key}.${i}`)) : null}
    </div>
  );

  let who = "";
  return (
    <div className="read" ref={box} tabIndex={0} role="region" aria-label="The steps">
      {process.summary ? <p className="read-about">{process.summary}</p> : null}
      <dl className="read-facts">
        <div>
          <dt>Starts when</dt>
          <dd>{process.trigger.description}</dd>
        </div>
        <div>
          <dt>In the end</dt>
          <dd>{process.outcome}</dd>
        </div>
      </dl>
      <ol className="read-list">
        {steps.map((s) => {
          const a = actor(s.node.actor);
          const changed = a && a !== who;
          if (a) who = a;
          return (
            <li key={s.node.id} className={`read-item${selected === s.node.id ? " is-selected" : ""}`}>
              <span className="read-num" aria-hidden="true">
                {s.n}
              </span>
              <div className="read-body">
                {changed ? <p className="read-who">{a}</p> : null}
                {item(s.node, s.usually ? `Usually: ${s.usually}` : s.node.type === "end" ? "Done" : undefined)}
                {selected === s.node.id ? card(s.node) : null}
                {s.others.map((w, i) => way(w, `${s.n}.${i}`))}
              </div>
            </li>
          );
        })}
      </ol>
      {process.rules?.length ? (
        <details className="fold simple-fold">
          <summary>
            Rules <span className="count">{process.rules.length}</span>
          </summary>
          <ul className="rule-list">
            {process.rules.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

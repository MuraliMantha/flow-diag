import { useMemo, useState } from "react";
import { connections, LAYER_LABELS } from "../../../src/shared/model";
import type { FlowMap, MapFlow, MapModule } from "../../../src/shared/schema";
import { editorLink, parseCodeRef } from "../util";
import { CheckIcon, CopyIcon, ExternalIcon } from "./Icons";

interface Props {
  map: FlowMap;
  root: string;
  flow: MapFlow | null;
  step: number;
  module: MapModule | null;
  onSelectModule: (id: string) => void;
  onSelectFlow: (id: string, moduleId?: string) => void;
  onStep: (index: number) => void;
}

function CodeRef({ root, value }: { root: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const ref = parseCodeRef(value);
  const href = editorLink(root, ref);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      // Clipboard can be blocked; the text is still selectable.
    }
  };
  return (
    <li className="code-ref">
      <code title={value}>{value}</code>
      <span className="code-ref-actions">
        {href ? (
          <a className="icon-btn icon-btn-sm" href={href} title="Open in VS Code" aria-label={`Open ${value} in VS Code`}>
            <ExternalIcon size={14} />
          </a>
        ) : null}
        <button type="button" className="icon-btn icon-btn-sm" onClick={copy} aria-label={`Copy ${value}`} title="Copy">
          {copied ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
        </button>
      </span>
    </li>
  );
}

export function Inspector({ map, root, flow, step, module, onSelectModule, onSelectFlow, onStep }: Props) {
  const current = flow?.steps[step];
  const modulesById = useMemo(() => new Map(map.modules.map((m) => [m.id, m])), [map.modules]);

  const neighbours = useMemo(() => {
    if (!module) return [];
    return connections(map.flows)
      .filter(([a, b]) => a === module.id || b === module.id)
      .map(([a, b]) => modulesById.get(a === module.id ? b : a))
      .filter((m): m is MapModule => !!m);
  }, [map.flows, module, modulesById]);

  const appearsIn = useMemo(
    () => (module ? map.flows.filter((f) => f.steps.some((s) => s.module === module.id)) : []),
    [map.flows, module],
  );

  return (
    <aside className="inspector" aria-label="Details">
      {flow && current ? (
        <section className="panel">
          <p className="eyebrow">
            Step {step + 1} of {flow.steps.length}
          </p>
          <h2 className="panel-title">{modulesById.get(current.module)?.name ?? current.module}</h2>
          <p className="step-action">{current.action}</p>
          {current.payload ? (
            <p className="payload">
              <span className="payload-label">Passes on</span>
              <code>{current.payload}</code>
            </p>
          ) : null}
          {current.code?.length ? (
            <>
              <h3 className="subhead">Code</h3>
              <ul className="code-list">
                {current.code.map((c) => (
                  <CodeRef key={c} root={root} value={c} />
                ))}
              </ul>
            </>
          ) : null}
        </section>
      ) : null}

      {module ? (
        <section className="panel">
          <p className="eyebrow">
            <span className={`layer-dot layer-${module.layer}`} aria-hidden="true" />
            {LAYER_LABELS[module.layer]}
          </p>
          <h2 className="panel-title">{module.name}</h2>
          {module.tech ? <p className="muted mono">{module.tech}</p> : null}
          <p className="body">{module.summary}</p>
          {module.paths?.length ? (
            <>
              <h3 className="subhead">Where the code lives</h3>
              <ul className="code-list">
                {module.paths.map((p) => (
                  <CodeRef key={p} root={root} value={p} />
                ))}
              </ul>
            </>
          ) : null}
          {neighbours.length ? (
            <>
              <h3 className="subhead">Talks to</h3>
              <div className="chips">
                {neighbours.map((n) => (
                  <button key={n.id} type="button" className="chip" onClick={() => onSelectModule(n.id)}>
                    <span className={`layer-dot layer-${n.layer}`} aria-hidden="true" />
                    {n.name}
                  </button>
                ))}
              </div>
            </>
          ) : null}
          {appearsIn.length ? (
            <>
              <h3 className="subhead">Part of these journeys</h3>
              <div className="chips">
                {appearsIn.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    className={`chip${flow?.id === f.id ? " is-active" : ""}`}
                    onClick={() => onSelectFlow(f.id, module.id)}
                  >
                    {f.name}
                  </button>
                ))}
              </div>
            </>
          ) : null}
        </section>
      ) : !flow ? (
        <section className="panel panel-hint">
          <h2 className="panel-title">Explore the map</h2>
          <p className="body">
            Pick a journey on the left to follow a request through the modules step by step, or click any module to
            see what it does and where its code lives.
          </p>
          <ul className="shortcut-list">
            <li><kbd>←</kbd> <kbd>→</kbd> step through a journey</li>
            <li><kbd>Space</kbd> play or pause</li>
            <li><kbd>/</kbd> search journeys</li>
            <li><kbd>+</kbd> <kbd>-</kbd> <kbd>0</kbd> zoom and fit</li>
            <li>Drag to pan, <kbd>Ctrl</kbd> + scroll to zoom</li>
          </ul>
        </section>
      ) : null}

      {flow ? (
        <section className="panel">
          <h3 className="subhead subhead-first">All steps</h3>
          <ol className="step-list">
            {flow.steps.map((s, i) => (
              <li key={i}>
                <button
                  type="button"
                  className={`step-item${i === step ? " is-current" : ""}${i < step ? " is-done" : ""}`}
                  onClick={() => onStep(i)}
                  aria-current={i === step ? "step" : undefined}
                >
                  <span className="step-num">{i + 1}</span>
                  <span className="step-text">
                    <span className="step-module">{modulesById.get(s.module)?.name ?? s.module}</span>
                    <span className="step-summary">{s.action}</span>
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </aside>
  );
}

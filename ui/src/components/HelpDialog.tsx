import { useEffect, useRef } from "react";

const KEYS: Array<[string[], string]> = [
  [["/"], "Search everything"],
  [["["], "Show or hide the list"],
  [["]"], "Show or hide the details"],
  [["F"], "Only the diagram"],
  [["←", "→"], "Previous or next step"],
  [["Space"], "Play or pause"],
  [["+", "-"], "Zoom in or out"],
  [["0"], "Show the whole picture"],
  [["Backspace"], "Up one level"],
  [["A"], "From code to the architecture picture"],
  [["P"], "From code to the journey"],
  [["Esc"], "Close or clear"],
];

const WORDS: Array<[string, string, string]> = [
  ["Journey", "business process", "What happens, in plain words, from a trigger to an outcome."],
  ["Code path", "trace", "The same thing step by step through the real functions."],
  ["What runs", "containers", "Every app, service, worker and database that is running."],
  ["Business area", "domain", "A part of the business, such as billing or support."],
  ["Code module", "module", "A package or app in the code that belongs to one business area."],
  ["Starting point", "entry point", "A page, endpoint, job or webhook where something can start."],
];

const SIMPLE_KEYS = new Set(["Search everything", "Previous or next step", "Zoom in or out", "Show the whole picture", "Close or clear"]);

export function HelpDialog({ simple, onClose, onTour }: { simple: boolean; onClose: () => void; onTour: (() => void) | null }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog ref={ref} className="help" aria-labelledby="help-title" onClose={onClose} onClick={(e) => e.target === ref.current && onClose()}>
      <div className="help-inner">
        <div className="help-head">
          <h1 id="help-title">Help</h1>
          {onTour ? (
            <button type="button" className="btn" onClick={onTour}>
              Take the tour
            </button>
          ) : null}
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            Close
          </button>
        </div>
        <h2>Keys</h2>
        <dl className="help-keys">
          {KEYS.filter(([, what]) => !simple || SIMPLE_KEYS.has(what)).map(([keys, what]) => (
            <div key={what}>
              <dt>
                {keys.map((k) => (
                  <kbd key={k}>{k}</kbd>
                ))}
              </dt>
              <dd>{what}</dd>
            </div>
          ))}
        </dl>
        <h2>Words</h2>
        <dl className="help-words">
          {(simple ? WORDS.slice(0, 1) : WORDS).map(([name, term, what]) => (
            <div key={name}>
              <dt>
                {name} {simple ? null : <span className="muted small">{term}</span>}
              </dt>
              <dd>{what}</dd>
            </div>
          ))}
        </dl>
      </div>
    </dialog>
  );
}

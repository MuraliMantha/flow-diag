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
  ["How it works in code", "trace", "The same thing step by step through the real functions."],
  ["What runs", "containers", "Every app, service, worker and database that is running."],
  ["Business area", "domain", "A part of the business, such as billing or support."],
  ["Code module", "module", "A package or app in the code that belongs to one business area."],
  ["Entry point", "inventory entry", "A page, endpoint, job or webhook where something can start."],
];

export function HelpDialog({ onClose, onTour }: { onClose: () => void; onTour: (() => void) | null }) {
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
          {KEYS.map(([keys, what]) => (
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
          {WORDS.map(([name, term, what]) => (
            <div key={name}>
              <dt>
                {name} <span className="muted small">{term}</span>
              </dt>
              <dd>{what}</dd>
            </div>
          ))}
        </dl>
      </div>
    </dialog>
  );
}

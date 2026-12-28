import { useEffect, useRef } from "react";

const KEY = "flow-diag:tour";
export function tourSeen(): boolean {
  try {
    return localStorage.getItem(KEY) === "done";
  } catch {
    return true;
  }
}
export function markTourSeen(): void {
  try {
    localStorage.setItem(KEY, "done");
  } catch {
    /* storage off: it may show again */
  }
}

export interface TourStep {
  title: string;
  text: string;
  /** Puts the page in the state the step talks about. */
  show: () => void;
}

interface Props {
  steps: TourStep[];
  at: number;
  onMove: (i: number) => void;
  onEnd: () => void;
}

/** A small card that walks through the app itself. It never blocks the page. */
export function Tour({ steps, at, onMove, onEnd }: Props) {
  const step = steps[at]!;
  const next = useRef<HTMLButtonElement>(null);
  const show = useRef(step.show);
  show.current = step.show;
  useEffect(() => {
    show.current();
    next.current?.focus({ preventScroll: true });
  }, [at]);
  const last = at === steps.length - 1;
  return (
    <section className="tour" role="dialog" aria-label={`Tour, step ${at + 1} of ${steps.length}`} onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), onEnd())}>
      <p className="tour-count">
        {at + 1} of {steps.length}
      </p>
      <div aria-live="polite">
        <h2>{step.title}</h2>
        <p>{step.text}</p>
      </div>
      <div className="tour-actions">
        <button type="button" className="btn btn-quiet" onClick={onEnd}>
          {last ? "Close" : "Skip"}
        </button>
        <span className="topbar-spacer" />
        {at > 0 ? (
          <button type="button" className="btn" onClick={() => onMove(at - 1)}>
            Back
          </button>
        ) : null}
        <button ref={next} type="button" className="btn btn-primary" onClick={() => (last ? onEnd() : onMove(at + 1))}>
          {last ? "Done" : "Next"}
        </button>
      </div>
    </section>
  );
}

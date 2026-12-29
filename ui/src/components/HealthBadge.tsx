import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Health } from "../../../src/shared/health";

/** The one message about whether the map can be trusted today. */
export function HealthBadge({ health, updated, children }: { health: Health | null; updated: string; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", down);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointerdown", down);
      window.removeEventListener("keydown", key);
    };
  }, [open]);
  if (!health) return null;
  return (
    <div className="health" ref={box}>
      <button type="button" className={`health-btn is-${health.state}`} aria-expanded={open} title={health.text} onClick={() => setOpen((o) => !o)}>
        <span className="health-dot" aria-hidden="true" />
        <span className="health-text">{health.text}</span>
      </button>
      {open ? (
        <div className="health-card" role="status">
          <p>{health.detail}</p>
          {children}
          {updated ? <p className="muted small">Map saved {updated}.</p> : null}
        </div>
      ) : null}
    </div>
  );
}

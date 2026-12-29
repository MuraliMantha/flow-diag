import { useEffect, useLayoutEffect, useRef, useState } from "react";

export interface Peek {
  title: string;
  text?: string;
}

const W = 280;
const GAP = 12;

/** What the clicked box is, beside it, while the details panel is closed. */
export function PeekCard({ peek, selection, onMore, onClose }: { peek: Peek; selection: string; onMore?: () => void; onClose: () => void }) {
  const card = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  // Where there is little room the card can cover the box: let the second click of a double-click through.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    setReady(false);
    const t = window.setTimeout(() => setReady(true), 500);
    return () => window.clearTimeout(t);
  }, [selection]);

  useLayoutEffect(() => {
    const el = card.current;
    const stage = el?.parentElement?.querySelector<HTMLElement>(".canvas");
    if (!el || !stage) return;
    let frame = 0;
    const place = () => {
      frame = 0;
      const box = stage.querySelector('.canvas-content [aria-pressed="true"]')?.getBoundingClientRect();
      const s = stage.getBoundingClientRect();
      const o = el.parentElement!.getBoundingClientRect();
      const h = el.offsetHeight;
      let left = s.right - W - GAP;
      let top = s.top + GAP;
      if (box && box.bottom > s.top && box.top < s.bottom) {
        top = box.top;
        if (box.right + GAP + W <= s.right) left = box.right + GAP;
        else if (box.left - GAP - W >= s.left) left = box.left - GAP - W;
        else {
          // No room beside it: below, or else above.
          left = Math.min(Math.max(box.left, s.left + GAP), s.right - W - GAP);
          top = box.bottom + GAP + h <= s.bottom ? box.bottom + GAP : box.top - GAP - h;
        }
      }
      setAt({ left: left - o.left, top: Math.max(s.top + GAP, Math.min(top, s.bottom - h - GAP)) - o.top });
    };
    const soon = () => (frame ||= requestAnimationFrame(place));
    place();
    // The picture may still be gliding to the selected box.
    const later = window.setTimeout(place, 350);
    const seen = new ResizeObserver(soon);
    seen.observe(stage);
    stage.addEventListener("scroll", soon, true);
    return () => {
      window.clearTimeout(later);
      cancelAnimationFrame(frame);
      seen.disconnect();
      stage.removeEventListener("scroll", soon, true);
    };
  }, [selection, peek.title, peek.text]);

  return (
    <div ref={card} className="peek" role="status" style={at ? { left: at.left, top: at.top, width: W, ...(ready ? {} : { pointerEvents: "none" }) } : { visibility: "hidden", width: W }}>
      <button type="button" className="icon-btn icon-btn-sm peek-close" onClick={onClose} aria-label="Close this card">
        ×
      </button>
      <p className="peek-title">{peek.title}</p>
      {peek.text ? <p className="peek-text">{peek.text}</p> : null}
      {onMore ? (
        <button type="button" className="link-btn" onClick={onMore}>
          All details
        </button>
      ) : null}
    </div>
  );
}

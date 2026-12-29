import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { mainRoute, partsPicture } from "../../../src/shared/parts";
import type { FlowMap } from "../../../src/shared/schema";
import { iconKey, KindIcon } from "../arch/KindIcon";

const ROWS = ["Who uses it", "What they see", "What does the work", "What it needs"];

/** At most eight boxes, with the main route from person to data. The other lines appear for the box you click. */
export function SimpleParts({ map }: { map: FlowMap }) {
  const [all, setAll] = useState(false);
  const { boxes, lines } = useMemo(() => partsPicture(map, all), [map, all]);
  const few = useMemo(() => partsPicture(map, false).boxes.length, [map]);
  const many = useMemo(() => partsPicture(map, true).boxes.length, [map]);
  const [picked, setPicked] = useState<string | null>(null);
  const sel = boxes.find((b) => b.id === picked) ?? null;
  const names = new Map(boxes.map((b) => [b.id, b.name]));
  const mine = sel ? lines.filter((l) => l.from === sel.id || l.to === sel.id) : all ? [] : mainRoute(boxes, lines);
  const near = new Set(mine.flatMap((l) => [l.from, l.to]));
  const area = useRef<HTMLDivElement>(null);
  const [drawn, setDrawn] = useState<Array<{ id: string; d: string }>>([]);

  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    const draw = () => {
      const o = el.getBoundingClientRect();
      const rect = (id: string) => el.querySelector(`[data-part="${CSS.escape(id)}"]`)?.getBoundingClientRect();
      setDrawn(
        mine.flatMap((l) => {
          const a = rect(l.from);
          const b = rect(l.to);
          if (!a || !b) return [];
          const [ax, bx] = [a.left + a.width / 2 - o.left, b.left + b.width / 2 - o.left];
          if (Math.abs(a.top - b.top) < 8) {
            const right = ax < bx;
            const y = a.top + a.height / 2 - o.top;
            return [{ id: `${l.from}>${l.to}`, d: `M ${(right ? a.right : a.left) - o.left} ${y} L ${(right ? b.left : b.right) - o.left} ${y}` }];
          }
          const down = a.top < b.top;
          const y1 = (down ? a.bottom : a.top) - o.top;
          const y2 = (down ? b.top : b.bottom) - o.top;
          const m = (y1 + y2) / 2;
          return [{ id: `${l.from}>${l.to}`, d: `M ${ax} ${y1} C ${ax} ${m} ${bx} ${m} ${bx} ${y2}` }];
        }),
      );
    };
    draw();
    const seen = new ResizeObserver(draw);
    seen.observe(el);
    return () => seen.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked, boxes, lines]);

  return (
    <main className="simple-parts">
      <div className="simple-parts-head">
        <h1>How it is built</h1>
        <p className="muted">Click a box to see what it does and what it works with.</p>
        {many > few ? (
          <button type="button" className="btn" aria-pressed={all} onClick={() => { setAll((x) => !x); setPicked(null); }}>
            {all ? "Show fewer boxes" : `Show everything (${many})`}
          </button>
        ) : null}
      </div>
      <div className="simple-parts-body">
        <div className="parts" ref={area}>
          <svg className="parts-lines" aria-hidden="true">
            <defs>
              <marker id="part-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
                <path d="M 0 0 L 10 5 L 0 10 z" />
              </marker>
            </defs>
            {drawn.map((l) => (
              <path key={l.id} d={l.d} markerEnd="url(#part-arrow)" />
            ))}
          </svg>
          {ROWS.map((name, row) => {
            const here = boxes.filter((b) => b.row === row);
            return here.length ? (
              <section key={name} className="parts-row" aria-label={name}>
                <h2>{name}</h2>
                <div>
                  {here.map((b) => (
                    <button key={b.id} type="button" data-part={b.id} className={`part${sel?.id === b.id ? " is-selected" : ""}${sel && !near.has(b.id) && sel.id !== b.id ? " is-far" : ""}`} aria-pressed={sel?.id === b.id} onClick={() => setPicked(sel?.id === b.id ? null : b.id)}>
                      <KindIcon name={iconKey(b.icon.type, b.icon.kind)} size={20} />
                      <span className="part-name">{b.name}</span>
                      <span className="part-text">{b.inside.length ? `${b.inside.slice(0, 3).map((x) => x.name).join(", ")}${b.inside.length > 3 ? ` and ${b.inside.length - 3} more` : ""}` : b.text}</span>
                    </button>
                  ))}
                </div>
              </section>
            ) : null;
          })}
        </div>
        {sel ? (
          <aside className="part-card" aria-label="About this part" aria-live="polite">
            <h2>{sel.name}</h2>
            <p>{sel.text}</p>
            {sel.inside.length ? (
              <>
                <h3>What is in it</h3>
                <dl className="simple-list">
                  {sel.inside.map((x) => (
                    <div key={x.name}>
                      <dt>{x.name}</dt>
                      <dd>{x.text}</dd>
                    </div>
                  ))}
                </dl>
              </>
            ) : null}
            {sel && mine.length ? (
              <>
                <h3>What it works with</h3>
                <ul>
                  {mine.map((l) => (
                    <li key={`${l.from}>${l.to}`}>
                      <strong>
                        {names.get(l.from)} → {names.get(l.to)}
                      </strong>
                      : {l.says.join(", ")}
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
          </aside>
        ) : null}
      </div>
    </main>
  );
}

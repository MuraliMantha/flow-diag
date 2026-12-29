import { forwardRef, useEffect, useMemo, useRef, useState } from "react";
import type { FlowMap } from "../../../src/shared/schema";
import { buildIndex, search, SEARCH_TYPE_NAMES, type SearchTarget } from "../../../src/shared/search";
import { SearchIcon } from "./Icons";

interface Props {
  map: FlowMap;
  /** Only what a reader who does not code can open. */
  simple?: boolean;
  onGo: (target: SearchTarget) => void;
}

/** Search across the whole map from the top bar. `/` focuses it; ↑ ↓ pick, Enter goes, Esc closes. */
export const GlobalSearch = forwardRef<HTMLInputElement, Props>(function GlobalSearch({ map, simple, onGo }, ref) {
  const index = useMemo(() => buildIndex(map).filter((i) => !simple || i.type === "process").map((i) => (simple ? { ...i, primary: [i.title] } : i)), [map, simple]);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const groups = useMemo(() => search(index, query), [index, query]);
  const flat = useMemo(() => groups.flatMap((g) => g.hits), [groups]);

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, []);

  const go = (i: number) => {
    const hit = flat[i];
    if (!hit) return;
    onGo(hit.item.target);
    setOpen(false);
    (document.activeElement as HTMLElement | null)?.blur();
  };

  let n = -1;
  const show = open && query.trim().length > 0;
  return (
    <div className="gsearch" ref={box}>
      <label className="gsearch-field">
        <SearchIcon />
        <span className="sr-only">Search the map</span>
        <input
          ref={ref}
          type="search"
          role="combobox"
          aria-expanded={show}
          aria-controls="gsearch-results"
          aria-activedescendant={show && flat[active] ? `gs-${active}` : undefined}
          placeholder={simple ? "Search…" : "Search everything…"}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") setActive((a) => Math.min(flat.length - 1, a + 1));
            else if (e.key === "ArrowUp") setActive((a) => Math.max(0, a - 1));
            else if (e.key === "Enter") go(active);
            else if (e.key === "Escape") {
              if (query) setQuery("");
              else (e.target as HTMLInputElement).blur();
              setOpen(false);
            } else return;
            e.preventDefault();
            e.stopPropagation();
          }}
        />
        <kbd className="gsearch-kbd" aria-hidden="true">/</kbd>
      </label>
      {show ? (
        <div className="gsearch-results" id="gsearch-results" role="listbox" aria-label="Search results">
          {groups.length === 0 ? <p className="gsearch-empty muted small">Nothing matches “{query}”.</p> : null}
          {groups.map((g) => (
            <div key={g.type} role="group" aria-label={SEARCH_TYPE_NAMES[g.type]}>
              <p className="gsearch-group">
                {SEARCH_TYPE_NAMES[g.type]}
                {g.total > g.hits.length ? <span className="muted"> · {g.hits.length} of {g.total}</span> : null}
              </p>
              {g.hits.map((h) => {
                n += 1;
                const i = n;
                return (
                  <button
                    key={h.item.key}
                    id={`gs-${i}`}
                    type="button"
                    role="option"
                    aria-selected={i === active}
                    className={`gsearch-hit${i === active ? " is-active" : ""}`}
                    onPointerEnter={() => setActive(i)}
                    onClick={() => go(i)}
                  >
                    <span className="gsearch-title">{h.item.title}</span>
                    {h.item.sub ? <span className="gsearch-sub">{h.item.sub}</span> : null}
                    {h.matched ? <span className="gsearch-match">{h.matched.length > 90 ? `${h.matched.slice(0, 89)}…` : h.matched}</span> : null}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
});

import { forwardRef, useMemo, useState, type ReactNode } from "react";
import type { FlowMap } from "../../../src/shared/schema";
import { SearchIcon } from "./Icons";

export interface NavEntry {
  id: string;
  name: string;
  area: string;
  meta?: string;
  /** Extra text the filter matches. */
  search?: string;
}

interface Props {
  map: FlowMap;
  title: string;
  label: string;
  entries: NavEntry[];
  selected: string | null;
  onSelect: (id: string) => void;
  placeholder: string;
  /** Filters shown above the list (actor, trigger...). */
  filters?: ReactNode;
  empty: ReactNode;
}

/** A list grouped by area (domain name when the area is a domain id), with a text filter. */
export const AreaNav = forwardRef<HTMLInputElement, Props>(function AreaNav({ map, title, label, entries, selected, onSelect, placeholder, filters, empty }, ref) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const areaName = useMemo(() => new Map(map.domains.map((d) => [d.id, d.name])), [map.domains]);
  const groups = useMemo(() => {
    const out = new Map<string, NavEntry[]>();
    for (const e of entries) {
      if (q && ![e.name, e.id, e.area, e.search].some((s) => s?.toLowerCase().includes(q))) continue;
      const a = areaName.get(e.area) ?? e.area;
      out.set(a, [...(out.get(a) ?? []), e]);
    }
    for (const list of out.values()) list.sort((a, b) => a.name.localeCompare(b.name));
    return [...out.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [entries, q, areaName]);

  return (
    <aside className="sidebar" aria-label={label}>
      <label className="search">
        <SearchIcon />
        <span className="sr-only">Filter {title.toLowerCase()}</span>
        <input ref={ref} type="search" placeholder={placeholder} value={query} onChange={(e) => setQuery(e.target.value)} />
      </label>
      {filters}
      {entries.length === 0 ? (
        <div className="nav-empty muted small">{empty}</div>
      ) : groups.length === 0 ? (
        <p className="muted small nav-empty">Nothing matches “{query}”.</p>
      ) : (
        groups.map(([area, list]) => (
          <div key={area}>
            <div className="sidebar-heading">
              <h2>
                {area} <span className="count">{list.length}</span>
              </h2>
            </div>
            <ul className="nav-list">
              {list.map((e) => (
                <li key={e.id}>
                  <button type="button" className={`nav-item${selected === e.id ? " is-active" : ""}`} aria-current={selected === e.id ? "true" : undefined} onClick={() => onSelect(e.id)}>
                    <span className="nav-name nav-name-wrap">{e.name}</span>
                    {e.meta ? <span className="nav-meta">{e.meta}</span> : null}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))
      )}
    </aside>
  );
});

import { forwardRef, useEffect, useMemo, useState, type ReactNode } from "react";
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
  /** Remembers what was opened last, per list. */
  recentKey: string;
  label: string;
  entries: NavEntry[];
  selected: string | null;
  onSelect: (id: string) => void;
  placeholder: string;
  /** Filters shown above the list (actor, trigger...). */
  filters?: ReactNode;
  empty: ReactNode;
}

const RECENT = 4;
/** A short list needs neither folding nor a "recent" group. */
const SHORT = 14;

function readRecent(key: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(`flow-diag:recent:${key}`) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** A list grouped by business area. Groups are folded except the one you are in. */
export const AreaNav = forwardRef<HTMLInputElement, Props>(function AreaNav({ map, recentKey, label, entries, selected, onSelect, placeholder, filters, empty }, ref) {
  const [query, setQuery] = useState("");
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const [recent, setRecent] = useState<string[]>(() => readRecent(recentKey));
  const q = query.trim().toLowerCase();
  const short = entries.length <= SHORT;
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

  useEffect(() => setRecent(readRecent(recentKey)), [recentKey]);
  // Opening an item moves it to the front of "Recent" for the next visit; the list does not jump under the pointer.
  useEffect(() => {
    if (!selected) return;
    try {
      const next = [selected, ...readRecent(recentKey).filter((x) => x !== selected)].slice(0, RECENT + 1);
      localStorage.setItem(`flow-diag:recent:${recentKey}`, JSON.stringify(next));
      setRecent((r) => (r.includes(selected) ? r : next));
    } catch {
      /* storage off */
    }
  }, [selected, recentKey]);

  const item = (e: NavEntry, key = e.id) => (
    <li key={key}>
      <button type="button" className={`nav-item${selected === e.id ? " is-active" : ""}`} aria-current={selected === e.id ? "true" : undefined} title={e.name} onClick={() => onSelect(e.id)}>
        <span className="nav-name">{e.name}</span>
        {e.meta ? <span className="nav-meta">{e.meta}</span> : null}
      </button>
    </li>
  );
  const recents = recent.filter((id) => id !== selected).flatMap((id) => entries.find((e) => e.id === id) ?? []).slice(0, RECENT);

  return (
    <aside className="sidebar" aria-label={label}>
      <label className="search">
        <SearchIcon />
        <span className="sr-only">{placeholder}</span>
        <input ref={ref} type="search" placeholder={placeholder} value={query} onChange={(e) => setQuery(e.target.value)} />
      </label>
      {filters}
      {!q && !short && recents.length ? (
        <div className="nav-recent">
          <p className="nav-heading">Recent</p>
          <ul className="nav-list">{recents.map((e) => item(e, `r-${e.id}`))}</ul>
        </div>
      ) : null}
      {entries.length === 0 ? (
        <div className="nav-empty muted small">{empty}</div>
      ) : groups.length === 0 ? (
        <p className="muted small nav-empty">Nothing matches “{query}”.</p>
      ) : (
        groups.map(([area, list]) => {
          const here = list.some((e) => e.id === selected);
          const open = q ? true : toggled[area] ?? (short || here);
          return (
            <div key={area}>
              <button type="button" className="nav-group" aria-expanded={open} onClick={() => setToggled((t) => ({ ...t, [area]: !open }))}>
                <span aria-hidden="true">{open ? "▾" : "▸"}</span>
                <span className="nav-name">{area}</span>
                <span className="nav-meta">{list.length}</span>
              </button>
              {open ? <ul className="nav-list nav-indent">{list.map((e) => item(e))}</ul> : null}
            </div>
          );
        })
      )}
    </aside>
  );
});

import { forwardRef, useMemo, useState } from "react";
import { ARCH_LEVELS, LEVEL_NAMES, type ArchLevel } from "../../../src/shared/arch";
import type { FlowMap } from "../../../src/shared/schema";
import { SearchIcon } from "../components/Icons";
import { tone } from "./ArchitectureView";
import { iconKey, KindIcon } from "./KindIcon";

interface Props {
  map: FlowMap;
  level: ArchLevel;
  focus?: string;
  selected: string | null;
  onNavigate: (level: ArchLevel, focus?: string, select?: string) => void;
}

const ORDER = ["frontend", "service", "realtime", "worker", "scheduler", "database", "cache", "queue", "storage", "external"];

export const ArchNav = forwardRef<HTMLInputElement, Props>(function ArchNav({ map, level, focus, selected, onNavigate }, searchRef) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const q = query.trim().toLowerCase();
  const match = (...parts: Array<string | undefined>) => !q || parts.some((p) => p?.toLowerCase().includes(q));

  const containers = useMemo(
    () =>
      [...map.containers].sort(
        (a, b) => ORDER.indexOf(a.external ? "external" : a.kind) - ORDER.indexOf(b.external ? "external" : b.kind) || a.name.localeCompare(b.name),
      ),
    [map.containers],
  );
  const domains = useMemo(() => [...map.domains].sort((a, b) => a.name.localeCompare(b.name)), [map.domains]);
  const modulesOf = useMemo(() => {
    const out = new Map<string, FlowMap["modules"]>();
    for (const m of map.modules) out.set(m.domain, [...(out.get(m.domain) ?? []), m]);
    for (const list of out.values()) list.sort((a, b) => a.name.localeCompare(b.name));
    return out;
  }, [map.modules]);

  const shownContainers = containers.filter((c) => match(c.name, c.tech, c.kind, c.id));
  const shownDomains = domains.filter((d) => match(d.name, d.id) || (modulesOf.get(d.id) ?? []).some((m) => match(m.name, m.id, ...(m.paths ?? []))));

  return (
    <aside className="sidebar" aria-label="Architecture">
      <div className="sidebar-heading">
        <h2>Levels</h2>
      </div>
      <div className="level-switch" role="tablist" aria-label="Architecture level">
        {ARCH_LEVELS.map((lv) => (
          <button
            key={lv}
            type="button"
            role="tab"
            aria-selected={level === lv}
            className={`level-btn${level === lv ? " is-active" : ""}`}
            disabled={lv === 3 && map.domains.length === 0}
            onClick={() => onNavigate(lv, lv === 3 ? focus ?? map.domains[0]?.id : undefined)}
            title={lv === 3 ? "Modules of one domain" : undefined}
          >
            <span className="level-num">L{lv}</span>
            {LEVEL_NAMES[lv]}
          </button>
        ))}
      </div>

      <label className="search">
        <SearchIcon />
        <span className="sr-only">Filter boxes</span>
        <input ref={searchRef} type="search" placeholder="Filter boxes" value={query} onChange={(e) => setQuery(e.target.value)} />
      </label>

      <div className="sidebar-heading">
        <h2>Containers</h2>
      </div>
      <ul className="nav-list">
        {shownContainers.map((c) => {
          const n = { type: "container" as const, kind: c.external ? "external" : c.kind, external: c.kind === "external" || !!c.external };
          return (
            <li key={c.id}>
              <button
                type="button"
                className={`nav-item${selected === `c:${c.id}` ? " is-active" : ""}`}
                onClick={() => onNavigate(level === 0 || level === 3 ? 1 : level, level === 2 ? focus : undefined, `c:${c.id}`)}
              >
                <span className={`nav-icon tone-text-${tone(n)}`}>
                  <KindIcon name={iconKey("container", n.kind)} size={14} />
                </span>
                <span className="nav-name">{c.name}</span>
                <span className="nav-meta">{c.kind}</span>
              </button>
            </li>
          );
        })}
      </ul>

      <div className="sidebar-heading">
        <h2>Domains</h2>
      </div>
      <ul className="nav-list">
        {shownDomains.map((d) => {
          const mods = modulesOf.get(d.id) ?? [];
          const expanded = open[d.id] ?? (!!q || (level === 3 && focus === d.id));
          return (
            <li key={d.id}>
              <div className="nav-row">
                <button
                  type="button"
                  className="nav-toggle"
                  aria-expanded={expanded}
                  aria-label={`${expanded ? "Hide" : "Show"} modules of ${d.name}`}
                  onClick={() => setOpen((o) => ({ ...o, [d.id]: !expanded }))}
                  disabled={mods.length === 0}
                >
                  {mods.length ? (expanded ? "▾" : "▸") : ""}
                </button>
                <button
                  type="button"
                  className={`nav-item${level === 3 && focus === d.id ? " is-active" : ""}`}
                  onClick={() => onNavigate(3, d.id)}
                >
                  <span className="nav-icon tone-text-domain">
                    <KindIcon name="domain" size={14} />
                  </span>
                  <span className="nav-name">{d.name}</span>
                  <span className="nav-meta">{mods.length}</span>
                </button>
              </div>
              {expanded && mods.length ? (
                <ul className="nav-list nav-sub">
                  {mods
                    .filter((m) => !q || match(d.name, d.id) || match(m.name, m.id, ...(m.paths ?? [])))
                    .map((m) => (
                      <li key={m.id}>
                        <button
                          type="button"
                          className={`nav-item${selected === `m:${m.id}` ? " is-active" : ""}`}
                          onClick={() => onNavigate(3, d.id, `m:${m.id}`)}
                        >
                          <span className="nav-icon tone-text-module">
                            <KindIcon name="module" size={13} />
                          </span>
                          <span className="nav-name">{m.name}</span>
                        </button>
                      </li>
                    ))}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ul>
      {shownContainers.length === 0 && shownDomains.length === 0 ? <p className="muted small nav-empty">Nothing matches “{query}”.</p> : null}
    </aside>
  );
});

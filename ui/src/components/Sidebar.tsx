import { forwardRef, useMemo, useState } from "react";
import { LAYER_LABELS, LAYERS } from "../../../src/shared/model";
import type { FlowMap, MapFlow } from "../../../src/shared/schema";
import { ChevronIcon, MapIcon, RouteIcon, SearchIcon } from "./Icons";

interface Props {
  map: FlowMap;
  flowId: string | null;
  query: string;
  onQuery: (q: string) => void;
  onSelectFlow: (id: string | null) => void;
}

const NO_AREA = "Other";

interface Group {
  area: string;
  flows: MapFlow[];
}

/** Groups journeys by area, keeping areas and journeys in a stable alphabetical order. */
function groupByArea(flows: MapFlow[]): Group[] {
  const groups = new Map<string, MapFlow[]>();
  for (const f of flows) {
    const area = f.area?.trim() || NO_AREA;
    groups.set(area, [...(groups.get(area) ?? []), f]);
  }
  return [...groups]
    .map(([area, list]) => ({ area, flows: list }))
    .sort((a, b) => (a.area === NO_AREA ? 1 : b.area === NO_AREA ? -1 : a.area.localeCompare(b.area)));
}

export const Sidebar = forwardRef<HTMLInputElement, Props>(function Sidebar(
  { map, flowId, query, onQuery, onSelectFlow },
  searchRef,
) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const q = query.trim().toLowerCase();

  const flows = useMemo(() => {
    if (!q) return map.flows;
    return map.flows.filter((f) =>
      [f.name, f.summary ?? "", f.area ?? ""].some((field) => field.toLowerCase().includes(q)),
    );
  }, [map.flows, q]);

  const grouped = useMemo(() => map.flows.some((f) => f.area), [map.flows]);
  const groups = useMemo(() => groupByArea(flows), [flows]);
  const activeArea = useMemo(() => {
    const active = map.flows.find((f) => f.id === flowId);
    return active ? active.area?.trim() || NO_AREA : null;
  }, [map.flows, flowId]);

  const coverage = useMemo(() => {
    const inventory = map.inventory ?? [];
    if (inventory.length === 0) return null;
    const covered = inventory.filter((e) => (e.flows ?? []).length > 0).length;
    return { covered, total: inventory.length, pct: Math.round((covered / inventory.length) * 100) };
  }, [map.inventory]);

  const layerCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of map.modules) counts.set(m.layer, (counts.get(m.layer) ?? 0) + 1);
    return counts;
  }, [map.modules]);

  const toggle = (area: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(area)) next.delete(area);
      else next.add(area);
      return next;
    });

  const renderFlow = (f: MapFlow) => (
    <button
      key={f.id}
      type="button"
      className={`journey${f.id === flowId ? " is-active" : ""}`}
      onClick={() => onSelectFlow(f.id)}
      aria-pressed={f.id === flowId}
      title={f.summary}
    >
      <RouteIcon />
      <span className="journey-text">
        <span className="journey-name">{f.name}</span>
        <span className="journey-meta">{f.steps.length} steps</span>
      </span>
    </button>
  );

  return (
    <nav className="sidebar" aria-label="Journeys">
      <button
        type="button"
        className={`journey journey-overview${flowId === null ? " is-active" : ""}`}
        onClick={() => onSelectFlow(null)}
        aria-pressed={flowId === null}
      >
        <MapIcon />
        <span className="journey-text">
          <span className="journey-name">Overview</span>
          <span className="journey-meta">
            {map.modules.length} modules · {map.flows.length} journeys
          </span>
          {coverage ? (
            <>
              <span className="journey-meta" title="Entry points in the code (pages, endpoints, jobs, webhooks…) that a journey covers">
                Coverage {coverage.covered}/{coverage.total} ({coverage.pct}%)
              </span>
              <span className="coverage-bar" aria-hidden="true">
                <span style={{ width: `${coverage.pct}%` }} />
              </span>
            </>
          ) : null}
        </span>
      </button>

      <div className="sidebar-heading">
        <h2>Journeys</h2>
      </div>
      {map.flows.length > 5 ? (
        <label className="search">
          <SearchIcon />
          <span className="sr-only">Search journeys</span>
          <input
            ref={searchRef}
            type="search"
            placeholder="Search journeys"
            value={query}
            onChange={(e) => onQuery(e.target.value)}
          />
        </label>
      ) : null}

      <div className="journey-list">
        {grouped
          ? groups.map((g) => {
              // Searching or holding the active journey always shows the group.
              const open = q !== "" || g.area === activeArea || !collapsed.has(g.area);
              const listId = `area-${g.area.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`;
              return (
                <div key={g.area} className="journey-group">
                  <button
                    type="button"
                    className="group-toggle"
                    aria-expanded={open}
                    aria-controls={listId}
                    onClick={() => toggle(g.area)}
                  >
                    <ChevronIcon size={14} />
                    <span className="group-name">{g.area}</span>
                    <span className="group-count">{g.flows.length}</span>
                  </button>
                  {open ? (
                    <div id={listId} className="journey-list">
                      {g.flows.map(renderFlow)}
                    </div>
                  ) : null}
                </div>
              );
            })
          : flows.map(renderFlow)}
        {map.flows.length === 0 ? (
          <p className="muted small">No journeys yet. Ask your agent to run /flow-diag:map, or to "map the checkout flow".</p>
        ) : flows.length === 0 ? (
          <p className="muted small">No journeys match "{query}".</p>
        ) : null}
      </div>

      <div className="legend" aria-label="Legend">
        {LAYERS.filter((l) => layerCounts.has(l)).map((l) => (
          <div key={l} className="legend-row">
            <span className={`layer-dot layer-${l}`} aria-hidden="true" />
            <span>{LAYER_LABELS[l]}</span>
            <span className="legend-count">{layerCounts.get(l)}</span>
          </div>
        ))}
      </div>
    </nav>
  );
});

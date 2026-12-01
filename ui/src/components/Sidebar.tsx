import { forwardRef, useMemo } from "react";
import { LAYER_LABELS, LAYERS } from "../../../src/shared/model";
import type { FlowMap } from "../../../src/shared/schema";
import { MapIcon, RouteIcon, SearchIcon } from "./Icons";

interface Props {
  map: FlowMap;
  flowId: string | null;
  query: string;
  onQuery: (q: string) => void;
  onSelectFlow: (id: string | null) => void;
}

export const Sidebar = forwardRef<HTMLInputElement, Props>(function Sidebar(
  { map, flowId, query, onQuery, onSelectFlow },
  searchRef,
) {
  const flows = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return map.flows;
    return map.flows.filter(
      (f) => f.name.toLowerCase().includes(q) || (f.summary ?? "").toLowerCase().includes(q),
    );
  }, [map.flows, query]);

  const layerCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of map.modules) counts.set(m.layer, (counts.get(m.layer) ?? 0) + 1);
    return counts;
  }, [map.modules]);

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
        {flows.map((f) => (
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
        ))}
        {map.flows.length === 0 ? (
          <p className="muted small">No journeys yet. Ask your agent to trace one, e.g. "map the checkout flow".</p>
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

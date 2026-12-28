import { useEffect, useMemo, useState } from "react";
import { diffCounts, diffIsEmpty, diffMaps, type MapDiff } from "../../../src/shared/diff";
import { builtFrom, headline, homeAreas, keyJourneys } from "../../../src/shared/home";
import type { FlowMap } from "../../../src/shared/schema";
import { api, type CodeChanges } from "../api";
import { iconKey, KindIcon } from "../arch/KindIcon";
import { SearchIcon } from "../components/Icons";

interface Props {
  projectId: string;
  map: FlowMap;
  /** Code links that no longer match the code; 0 when unknown. */
  stale: number;
  /** What changed in the code since the map was checked; null while unknown. */
  changes: CodeChanges | null;
  uncovered: number;
  onSearch: () => void;
  onTour: () => void;
  onJourney: (id: string, step?: string) => void;
  onJourneys: () => void;
  onPart: (containerId: string) => void;
  onPicture: () => void;
  onArea: (domainId: string) => void;
  onStale: () => void;
  onUncovered: () => void;
  onCompare: () => void;
}

const AREAS = 8;

/** The first page: what the app does, in words. Everything on it comes from the saved map. */
export function HomeView(p: Props) {
  const { map } = p;
  const journeys = useMemo(() => keyJourneys(map), [map]);
  const parts = useMemo(() => builtFrom(map), [map]);
  const areas = useMemo(() => homeAreas(map), [map]);
  const [allAreas, setAllAreas] = useState(false);
  const [diff, setDiff] = useState<MapDiff | null>(null);

  // What changed since the last commit. No git, or never committed: say nothing.
  useEffect(() => {
    let live = true;
    setDiff(null);
    api
      .committed(p.projectId)
      .then((r) => live && r.before && setDiff(diffMaps(r.before, map)))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [p.projectId, map]);
  const affected = p.changes?.tracked ? p.changes.impact.journeys.filter((j) => j.reach === "lines") : [];
  const [allAffected, setAllAffected] = useState(false);
  const counts = diff && !diffIsEmpty(diff) ? diffCounts(diff) : null;

  return (
    <main className="home">
      <div className="home-inner">
        <header className="home-head">
          <h1>{map.project.name}</h1>
          {map.project.description ? <p className="home-about">{map.project.description}</p> : null}
          <p className="home-facts">{headline(map)}</p>
          <div className="home-actions">
            <button type="button" className="home-search" onClick={p.onSearch}>
              <SearchIcon />
              <span>Find a journey, a page, an endpoint or a file</span>
              <kbd>/</kbd>
            </button>
            {map.processes.length && map.traces.length ? (
              <button type="button" className="btn" onClick={p.onTour}>
                Take the tour
              </button>
            ) : null}
          </div>
        </header>

        <section aria-labelledby="home-journeys">
          <div className="home-section-head">
            <h2 id="home-journeys">Start with these journeys</h2>
            {map.processes.length > journeys.length ? (
              <button type="button" className="link-btn" onClick={p.onJourneys}>
                See all {map.processes.length}
              </button>
            ) : null}
          </div>
          {journeys.length ? (
            <>
              <ul className="home-journeys">
                {journeys.map((j) => (
                  <li key={j.id}>
                    <button type="button" className="home-card" onClick={() => p.onJourney(j.id)}>
                      <span className="home-card-area">{j.areaName}</span>
                      <span className="home-card-name">{j.name}</span>
                      <span className="home-card-note">{j.outcome}</span>
                    </button>
                  </li>
                ))}
              </ul>
              <p className="muted small">One per business area: first the ones a person starts, then the ones that cover the most of the app.</p>
            </>
          ) : (
            <p className="body muted">
              No journeys yet. Ask your agent to run <code>/flow-diag:map</code>; they appear here as they are saved.
            </p>
          )}
        </section>

        {affected.length || counts || p.stale > 0 || p.uncovered > 0 ? (
          <ul className="home-notes" aria-label="Worth a look">
            {affected.length ? (
              <li className="home-changed">
                <span>
                  Code changed since this map: {affected.length} journey{affected.length === 1 ? "" : "s"} to review. Ask your agent to run <code>/flow-diag:refresh</code>.
                </span>
                <button type="button" className="link-btn" aria-expanded={allAffected} onClick={() => setAllAffected((a) => !a)}>
                  {allAffected ? "Hide" : "See which"}
                </button>
                {allAffected ? (
                  <ul>
                    {affected.map((j) => (
                      <li key={j.id}>
                        <button type="button" className="link-btn" onClick={() => p.onJourney(j.id, j.steps.find((s) => s.reach === "lines")?.id)}>
                          {j.name}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            ) : null}
            {counts ? (
              <li>
                <span>
                  The map changed since the last commit: {counts.added} added, {counts.removed} removed, {counts.changed} changed.
                </span>
                <button type="button" className="link-btn" onClick={p.onCompare}>
                  See the changes
                </button>
              </li>
            ) : null}
            {p.stale > 0 ? (
              <li>
                <span>
                  {p.stale} link{p.stale === 1 ? "" : "s"} to the code {p.stale === 1 ? "is" : "are"} out of date.
                </span>
                <button type="button" className="link-btn" onClick={p.onStale}>
                  See which
                </button>
              </li>
            ) : null}
            {p.uncovered > 0 ? (
              <li>
                <span>
                  {p.uncovered} entry point{p.uncovered === 1 ? " is" : "s are"} not explained yet.
                </span>
                <button type="button" className="link-btn" onClick={p.onUncovered}>
                  See which
                </button>
              </li>
            ) : null}
          </ul>
        ) : null}

        {parts.length ? (
          <section aria-labelledby="home-built">
            <div className="home-section-head">
              <h2 id="home-built">How it is built</h2>
              <button type="button" className="link-btn" onClick={p.onPicture}>
                See the picture
              </button>
            </div>
            <dl className="home-built">
              {parts.map((part) => (
                <div key={part.label}>
                  <dt>{part.label}</dt>
                  <dd>
                    {part.items.map((c) => {
                      const kind = map.containers.find((x) => x.id === c.id)!;
                      return (
                        <button key={c.id} type="button" className="chip" title={c.note} onClick={() => p.onPart(c.id)}>
                          <KindIcon name={iconKey("container", kind.external ? "external" : kind.kind)} size={13} />
                          {c.name}
                        </button>
                      );
                    })}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ) : null}

        {areas.length ? (
          <section aria-labelledby="home-areas">
            <div className="home-section-head">
              <h2 id="home-areas">Business areas</h2>
              {areas.length > AREAS ? (
                <button type="button" className="link-btn" aria-expanded={allAreas} onClick={() => setAllAreas((a) => !a)}>
                  {allAreas ? "Show fewer" : `Show all ${areas.length}`}
                </button>
              ) : null}
            </div>
            <ul className="home-areas">
              {(allAreas ? areas : areas.slice(0, AREAS)).map((a) => (
                <li key={a.id}>
                  <button type="button" className="home-area" onClick={() => p.onArea(a.id)}>
                    <span className="home-card-name">{a.name}</span>
                    <span className="home-card-note">{a.summary}</span>
                    {a.journeys ? (
                      <span className="home-card-area">
                        {a.journeys} journey{a.journeys === 1 ? "" : "s"}
                      </span>
                    ) : null}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </main>
  );
}

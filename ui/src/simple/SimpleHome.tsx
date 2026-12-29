import { useMemo, useState } from "react";
import { homeRoles } from "../../../src/shared/home";
import type { FlowMap } from "../../../src/shared/schema";
import { KindIcon } from "../arch/KindIcon";
import { SearchIcon } from "../components/Icons";

interface Props {
  map: FlowMap;
  role: string | null;
  onRole: (id: string) => void;
  onJourney: (id: string) => void;
  onBuilt: () => void;
  onSearch: () => void;
}

const FIRST = 6;

/** What the app is, who uses it, and what each of them can do. */
export function SimpleHome({ map, role, onRole, onJourney, onBuilt, onSearch }: Props) {
  const roles = useMemo(() => homeRoles(map), [map]);
  const now = roles.find((r) => r.id === role) ?? roles[0];
  const [all, setAll] = useState<string | null>(null);
  const [areas, words] = [map.domains, map.project.glossary ?? []];
  const shown = now ? (all === now.id ? now.journeys : now.journeys.slice(0, FIRST)) : [];
  return (
    <main className="home simple-home">
      <div className="home-inner">
        <header className="home-head">
          <h1>{map.project.name}</h1>
          {map.project.description ? <p className="home-about">{map.project.description}</p> : null}
          <div className="home-actions">
            <button type="button" className="home-search" onClick={onSearch}>
              <SearchIcon />
              <span>What do you want to understand?</span>
              <kbd>/</kbd>
            </button>
            {map.containers.length ? (
              <button type="button" className="btn" onClick={onBuilt}>
                How it is built
              </button>
            ) : null}
          </div>
        </header>

        {now ? (
          <section aria-labelledby="simple-who">
            <h2 id="simple-who" className="simple-h2">
              Who do you want to follow?
            </h2>
            <div className="role-row">
              {roles.map((r) => (
                <button key={r.id} type="button" className={`role${r.id === now.id ? " is-active" : ""}`} aria-pressed={r.id === now.id} onClick={() => onRole(r.id)}>
                  <KindIcon name={r.id === "auto" ? "scheduler" : "person"} size={18} />
                  <span>{r.name}</span>
                  <span className="count">{r.journeys.length}</span>
                </button>
              ))}
            </div>
            <h2 className="simple-h2">{now.id === "auto" ? "What happens without anyone starting it" : `What happens for: ${now.name}`}</h2>
            <ul className="home-journeys">
              {shown.map((j) => (
                <li key={j.id}>
                  <button type="button" className="home-card" onClick={() => onJourney(j.id)}>
                    <span className="home-card-area">{j.areaName}</span>
                    <span className="home-card-name">{j.name}</span>
                    <span className="home-card-note">{j.outcome}</span>
                  </button>
                </li>
              ))}
            </ul>
            {now.journeys.length > FIRST ? (
              <button type="button" className="btn simple-more" aria-expanded={all === now.id} onClick={() => setAll(all === now.id ? null : now.id)}>
                {all === now.id ? "Show fewer" : `Show all ${now.journeys.length}`}
              </button>
            ) : null}
          </section>
        ) : (
          <p className="body muted">Nothing to show yet. Ask your agent to map this project; journeys appear here as they are saved.</p>
        )}

        {areas.some((a) => a.summary) ? (
          <details className="fold simple-fold">
            <summary>
              Parts of the business <span className="count">{areas.length}</span>
            </summary>
            <dl className="simple-list">
              {areas.map((a) => (
                <div key={a.id}>
                  <dt>{a.name}</dt>
                  <dd>{a.summary}</dd>
                </div>
              ))}
            </dl>
          </details>
        ) : null}
        {words.length ? (
          <details className="fold simple-fold">
            <summary>
              Words used here <span className="count">{words.length}</span>
            </summary>
            <dl className="simple-list">
              {words.map((g) => (
                <div key={g.word}>
                  <dt>{g.word}</dt>
                  <dd>{g.meaning}</dd>
                </div>
              ))}
            </dl>
          </details>
        ) : null}
      </div>
    </main>
  );
}

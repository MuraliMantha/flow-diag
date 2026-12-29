import { StrictMode, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { FlowMap } from "../../src/shared/schema";
import { playPath } from "../../src/shared/swimlane";
import { AreaNav } from "./components/AreaNav";
import { GlobalSearch } from "./components/GlobalSearch";
import { ThemeToggle } from "./components/ThemeToggle";
import { Workspace } from "./components/Workspace";
import { ProcessView } from "./process/ProcessView";
import { SimpleHome } from "./simple/SimpleHome";
import { SimpleJourney } from "./simple/SimpleJourney";
import { SimpleParts } from "./simple/SimpleParts";
import "./styles.css";
import { applyTheme, storedTheme } from "./theme";
import { isTypingTarget } from "./util";

/** The page made by "flow-diag publish": the Simple view alone, from a map inside the page. No server. */
type Page = "home" | "journeys" | "built";
const read = (): { page: Page; id: string } => {
  const [page, id = ""] = window.location.hash.replace(/^#\/?/, "").split("/");
  return { page: page === "journeys" || page === "built" ? page : "home", id };
};
const go = (page: Page, id?: string) => {
  window.location.hash = page === "home" ? "" : `${page}${id ? `/${id}` : ""}`;
};
const PAGES: Array<[Page, string]> = [["home", "Home"], ["journeys", "Journeys"], ["built", "How it is built"]];

function Share({ map }: { map: FlowMap }) {
  const [at, setAt] = useState(read);
  const [node, setNode] = useState<string | null>(null);
  const [role, setRole] = useState<string | null>(null);
  const [pane, setPane] = useState<"both" | "list" | "picture">("both");
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onHash = () => {
      setAt(read());
      setNode(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || isTypingTarget(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      search.current?.focus();
      e.preventDefault();
    };
    window.addEventListener("hashchange", onHash);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener("keydown", onKey);
    };
  }, []);
  const p = map.processes.find((x) => x.id === at.id) ?? map.processes[0];
  const path = useMemo(() => (p ? playPath(p, {}) : []), [p]);

  let body;
  if (at.page === "built") body = <SimpleParts map={map} />;
  else if (at.page === "journeys" && p)
    body = (
      <Workspace
        view="simple"
        focus={false}
        leftName="Journeys"
        selection={null}
        left={
          <AreaNav
            map={map}
            recentKey="share"
            label="Journeys"
            entries={map.processes.map((x) => ({ id: x.id, name: x.name, area: x.area, search: `${x.trigger.description} ${x.outcome}` }))}
            selected={p.id}
            onSelect={(id) => go("journeys", id)}
            placeholder="Find a journey"
            empty={<>No journeys yet.</>}
          />
        }
      >
        <main className="stage">
          <div className="stage-head">
            <h1>{p.name}</h1>
            <div className="stage-actions">
              <div className="mode" role="group" aria-label="Show">
                {(["both", "list", "picture"] as const).map((x) => (
                  <button key={x} type="button" aria-pressed={pane === x} onClick={() => setPane(x)}>
                    {x === "both" ? "Both" : x === "list" ? "Steps" : "Picture"}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className={`simple-stage is-${pane}`}>
            {pane !== "picture" ? <SimpleJourney map={map} process={p} selected={node} onSelect={setNode} /> : null}
            {pane !== "list" ? (
              <ProcessView
                map={map}
                process={p}
                selected={node}
                path={path}
                showAll={false}
                plain
                onSelect={(n) => {
                  setNode(n);
                  if (n && pane === "picture") setPane("both");
                }}
                fitKey={p.id}
              />
            ) : null}
          </div>
        </main>
      </Workspace>
    );
  else body = <SimpleHome map={map} role={role} onRole={setRole} onJourney={(id) => go("journeys", id)} onBuilt={() => go("built")} onSearch={() => search.current?.focus()} />;

  return (
    <div className="app">
      <header className="topbar">
        <nav className="view-tabs" aria-label="View">
          {PAGES.filter(([id]) => (id === "journeys" ? map.processes.length : id === "built" ? map.containers.length : true)).map(([id, name]) => (
            <button key={id} type="button" className={`view-tab${at.page === id ? " is-active" : ""}`} aria-current={at.page === id ? "page" : undefined} onClick={() => go(id)}>
              {name}
            </button>
          ))}
        </nav>
        <GlobalSearch ref={search} map={map} simple onGo={(t) => t.view === "process" && go("journeys", t.id)} />
        <div className="topbar-spacer" />
        <ThemeToggle />
      </header>
      {body}
    </div>
  );
}

applyTheme(storedTheme());
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Share map={JSON.parse(document.getElementById("map")!.textContent!) as FlowMap} />
  </StrictMode>,
);

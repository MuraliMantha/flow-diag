import { useEffect, useMemo, useState } from "react";
import { areaCoverage, type EntryStatus, type InventoryRow } from "../../../src/shared/inventory";
import type { FlowMap } from "../../../src/shared/schema";
import type { RefReport, StaleRef } from "../api";
import { CodeRef } from "../components/CodeRef";
import { RepairLinks } from "./RepairLinks";
import { SearchIcon } from "../components/Icons";

interface Props {
  projectId: string;
  onRepaired: () => void;
  map: FlowMap;
  root: string;
  rows: InventoryRow[];
  refs: RefReport | null;
  refsError: string | null;
  initialQuery: string;
  initialStatus: EntryStatus | "";
  /** Show the stale references list open. */
  showStale: boolean;
  onOpenTrace: (id: string, step?: number) => void;
  onOpenBox: (id: string) => void;
}

type SortKey = "kind" | "name" | "area" | "container" | "module" | "traces" | "status";

const STATUS_NAMES: Record<EntryStatus, string> = { covered: "Explained", uncovered: "Not explained", ignored: "Ignored", stale: "Outdated link" };
const STATUS_ORDER: EntryStatus[] = ["stale", "uncovered", "covered", "ignored"];
const FIRST_SLICE = 80;
const NEXT_SLICE = 200;

/** "trace checkout step 3" → a link target. */
function whereTarget(where: string): { trace: string; step?: number } | { box: string } | null {
  const t = where.match(/^trace (\S+)(?: step (\d+))?/);
  if (t) return { trace: t[1]!, ...(t[2] ? { step: Number(t[2]) } : {}) };
  const b = where.match(/^(?:module|container) (\S+)/);
  return b ? { box: b[1]! } : null;
}

export function InventoryView({ projectId, onRepaired, map, root, rows, refs, refsError, initialQuery, initialStatus, showStale, onOpenTrace, onOpenBox }: Props) {
  const [query, setQuery] = useState(initialQuery);
  const [kind, setKind] = useState("");
  const [area, setArea] = useState("");
  const [status, setStatus] = useState<EntryStatus | "">(initialStatus);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "status", dir: 1 });
  const [staleOpen, setStaleOpen] = useState(showStale);
  // Big inventories (800+ entries) render in slices so the first rows show at once.
  const [limit, setLimit] = useState(FIRST_SLICE);

  const names = useMemo(() => {
    const m = new Map<string, string>();
    for (const d of map.domains) m.set(`d:${d.id}`, d.name);
    for (const c of map.containers) m.set(`c:${c.id}`, c.name);
    for (const x of map.modules) m.set(`m:${x.id}`, x.name);
    for (const t of map.traces) m.set(`t:${t.id}`, t.name);
    return m;
  }, [map]);
  const areaName = (a: string) => names.get(`d:${a}`) ?? a;
  const coverage = useMemo(() => areaCoverage(map, rows), [map, rows]);
  const kinds = useMemo(() => [...new Set(rows.map((r) => r.kind))].sort(), [rows]);
  const total = rows.length;
  const covered = coverage.reduce((n, a) => n + a.covered, 0);

  const q = query.trim().toLowerCase();
  const shown = useMemo(() => {
    const list = rows.filter(
      (r) =>
        (!kind || r.kind === kind) &&
        (!area || r.area === area) &&
        (!status || r.status === status) &&
        (!q || [r.name, r.code, r.area, areaName(r.area), r.module, r.container, ...r.traces.map((t) => names.get(`t:${t}`))].some((s) => s?.toLowerCase().includes(q))),
    );
    const val = (r: InventoryRow): string | number => {
      switch (sort.key) {
        case "traces":
          return r.traces.length;
        case "status":
          return STATUS_ORDER.indexOf(r.status);
        case "area":
          return areaName(r.area);
        case "container":
          return r.container ? names.get(`c:${r.container}`) ?? r.container : "";
        case "module":
          return r.module ? names.get(`m:${r.module}`) ?? r.module : "";
        default:
          return r[sort.key];
      }
    };
    return [...list].sort((a, b) => {
      const x = val(a);
      const y = val(b);
      const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
      return c * sort.dir || a.name.localeCompare(b.name);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, kind, area, status, q, sort, names]);

  useEffect(() => {
    if (limit >= shown.length) return;
    const t = window.setTimeout(() => setLimit((l) => l + NEXT_SLICE), 16);
    return () => window.clearTimeout(t);
  }, [limit, shown.length]);

  const head = (key: SortKey, label: string) => (
    <th scope="col" aria-sort={sort.key === key ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
      <button type="button" className="th-sort" onClick={() => setSort((s) => ({ key, dir: s.key === key ? ((-s.dir) as 1 | -1) : 1 }))}>
        {label}
        <span aria-hidden="true">{sort.key === key ? (sort.dir === 1 ? " ▲" : " ▼") : ""}</span>
      </button>
    </th>
  );

  const open = (r: InventoryRow) => {
    if (r.traces[0]) onOpenTrace(r.traces[0]);
    else if (r.module) onOpenBox(r.module);
    else if (r.container) onOpenBox(r.container);
  };

  return (
    <main className="stage inventory">
      <div className="stage-head">
        <div className="stage-title">
          <h1>Entry points</h1>
          <p className="muted">
            Every page, endpoint, job and webhook where something can start. {covered} of {total} are explained.
          </p>
        </div>
      </div>
      <div className="inv-body">
        {coverage.length ? (
          <ul className="inv-coverage" aria-label="Coverage per area">
            {coverage.map((a) => (
              <li key={a.area}>
                <button type="button" className={`inv-area${area === a.area ? " is-active" : ""}`} onClick={() => setArea(area === a.area ? "" : a.area)} aria-pressed={area === a.area}>
                  <span className="inv-area-name">{a.name}</span>
                  <span className="inv-area-num">
                    {a.covered}/{a.total}
                  </span>
                  <span className="inv-bar" aria-hidden="true">
                    <span style={{ width: `${a.total ? (a.covered / a.total) * 100 : 0}%` }} className={a.covered === a.total ? "is-full" : ""} />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}

        {refs?.noSource ? (
          <p className="muted small">The code is not here: none of the {refs.checked} code references exist under this project, so they are not checked.</p>
        ) : null}
        {refs && refs.stale.length && !refs.noSource ? (
          <section className={`inv-stale${staleOpen ? " is-open" : ""}`}>
            <button type="button" className="inv-stale-head" aria-expanded={staleOpen} onClick={() => setStaleOpen((o) => !o)}>
              <span aria-hidden="true">⚠</span> {refs.stale.length} outdated link{refs.stale.length === 1 ? "" : "s"} to the code, of {refs.checked}
              <span className="muted small">{staleOpen ? "Hide" : "Show"}</span>
            </button>
            {staleOpen ? (
              <>
                <RepairLinks projectId={projectId} onDone={onRepaired} />
                <ul className="inv-stale-list">
                  {refs.stale.map((s: StaleRef, i) => {
                    const target = whereTarget(s.where);
                    return (
                      <li key={`${s.where}|${s.ref}|${i}`}>
                        {target ? (
                          <button type="button" className="link-btn" onClick={() => ("trace" in target ? onOpenTrace(target.trace, target.step) : onOpenBox(target.box))}>
                            {s.where}
                          </button>
                        ) : (
                          <span>{s.where}</span>
                        )}
                        <code>{s.ref}</code>
                        <span className="muted small">
                          {s.problem}
                          {s.suggestion ? ` · try ${s.suggestion}` : ""}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </>
            ) : null}
          </section>
        ) : null}
        {refsError ? <p className="muted small">Could not check code references: {refsError}</p> : null}

        {total > 0 ? (
          <div className="inv-filters">
            <label className="search">
              <SearchIcon />
              <span className="sr-only">Filter entries</span>
              <input type="search" placeholder="Filter by name, path, module or code path" value={query} onChange={(e) => setQuery(e.target.value)} />
            </label>
            <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Kind">
              <option value="">Every kind</option>
              {kinds.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
            <select value={status} onChange={(e) => setStatus(e.target.value as EntryStatus | "")} aria-label="Status">
              <option value="">Any status</option>
              {STATUS_ORDER.map((s) => (
                <option key={s} value={s}>
                  {STATUS_NAMES[s]}
                </option>
              ))}
            </select>
            <span className="muted small inv-count">
              {shown.length} of {total}
            </span>
          </div>
        ) : null}

        {total === 0 ? (
          <p className="body muted">No inventory yet: the pages, endpoints, jobs, webhooks and consumers the code has. Ask your agent to run <code>/flow-diag:map</code> to list them.</p>
        ) : (
          <div className="inv-table-wrap">
            <table className="inv-table">
              <thead>
                <tr>
                  {head("kind", "Kind")}
                  {head("name", "Name")}
                  {head("area", "Area")}
                  {head("container", "Runs in")}
                  {head("module", "Module")}
                  {head("traces", "In code")}
                  {head("status", "Status")}
                </tr>
              </thead>
              <tbody>
                {shown.slice(0, limit).map((r) => (
                  <tr key={r.key} className={`inv-row is-${r.status}`} onClick={() => open(r)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && open(r)}>
                    <td>
                      <span className="entry-kind">{r.kind}</span>
                    </td>
                    <td className="inv-name">
                      <code>{r.name}</code>
                      {r.code ? (
                        <ul className="code-list inv-code" onClick={(e) => e.stopPropagation()}>
                          <CodeRef root={root} value={r.code} />
                        </ul>
                      ) : null}
                    </td>
                    <td>{areaName(r.area)}</td>
                    <td>{r.container ? names.get(`c:${r.container}`) ?? r.container : ""}</td>
                    <td>{r.module ? names.get(`m:${r.module}`) ?? r.module : ""}</td>
                    <td>
                      {r.traces.length ? (
                        <span className="inv-traces">
                          {r.traces.slice(0, 2).map((t) => (
                            <button
                              key={t}
                              type="button"
                              className="link-btn"
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenTrace(t);
                              }}
                            >
                              {names.get(`t:${t}`) ?? t}
                            </button>
                          ))}
                          {r.traces.length > 2 ? <span className="muted small">+{r.traces.length - 2}</span> : null}
                        </span>
                      ) : (
                        <span className="muted">none</span>
                      )}
                    </td>
                    <td>
                      <span className={`inv-status is-${r.status}`} title={r.note}>
                        {STATUS_NAMES[r.status]}
                      </span>
                    </td>
                  </tr>
                ))}
                {shown.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="inv-none muted">
                      No entry matches these filters.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </main>
  );
}

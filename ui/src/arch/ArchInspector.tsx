import { useMemo } from "react";
import { edgeDetails, LEVEL_NAMES, nodeDetails, type ArchEdge, type ArchGraph, type ArchNode, type ItemRef } from "../../../src/shared/arch";
import type { FlowMap } from "../../../src/shared/schema";
import { CodeRef } from "../components/CodeRef";
import { iconKey, KindIcon } from "./KindIcon";
import { tone } from "./ArchitectureView";

interface Props {
  map: FlowMap;
  root: string;
  graph: ArchGraph;
  selected: string | null;
  selectedEdge: string | null;
  onSelect: (id: string) => void;
  onNavigate: (level: ArchGraph["level"], focus?: string) => void;
  onOpenTrace: (id: string) => void;
  onOpenProcess: (id: string) => void;
}

const KIND_NAMES: Record<string, string> = {
  frontend: "Frontend",
  service: "Service",
  realtime: "Realtime server",
  worker: "Worker",
  scheduler: "Scheduler",
  database: "Database",
  cache: "Cache",
  queue: "Queue / broker",
  storage: "Storage",
  external: "External system",
  person: "Actor · person",
  system: "Actor · schedule",
  domain: "Domain",
  module: "Module",
};

const LEVEL_HELP: Record<number, string> = {
  0: "Who uses the system and which outside systems it depends on.",
  1: "Everything that is deployed or runs, and how they talk. Double-click a container to see the business domains inside it.",
  2: "Business domains inside the containers they run in. Double-click a domain to see its modules.",
  3: "The modules of one domain, with the boxes they talk to.",
};

function entityOf(map: FlowMap, n: ArchNode) {
  if (n.type === "actor") return map.actors.find((a) => a.id === n.ref);
  if (n.type === "container") return map.containers.find((c) => c.id === n.ref);
  if (n.type === "domain") return map.domains.find((d) => d.id === n.ref);
  if (n.type === "module") return map.modules.find((m) => m.id === n.ref);
  return undefined;
}

function groupByKind(edges: ArchEdge[]): Array<[string, ArchEdge[]]> {
  const out = new Map<string, ArchEdge[]>();
  for (const e of edges) out.set(e.kind, [...(out.get(e.kind) ?? []), e]);
  return [...out.entries()].sort(([a], [b]) => a.localeCompare(b));
}

function Links({ title, items, onOpen }: { title: string; items: ItemRef[]; onOpen?: (id: string) => void }) {
  if (items.length === 0) return null;
  return (
    <>
      <h3 className="subhead">
        {title} <span className="count">{items.length}</span>
      </h3>
      <div className="chips">
        {items.slice(0, 40).map((t) =>
          onOpen ? (
            <button key={t.id} type="button" className="chip" onClick={() => onOpen(t.id)}>
              {t.name}
            </button>
          ) : (
            <span key={t.id} className="chip chip-static">
              {t.name}
            </span>
          ),
        )}
        {items.length > 40 ? <span className="muted small">and {items.length - 40} more</span> : null}
      </div>
    </>
  );
}

export function ArchInspector({ map, root, graph, selected, selectedEdge, onSelect, onNavigate, onOpenTrace, onOpenProcess }: Props) {
  const byId = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph]);
  const node = selected ? byId.get(selected) ?? null : null;
  const edge = selectedEdge ? graph.edges.find((e) => e.id === selectedEdge) ?? null : null;
  const details = useMemo(() => (node ? nodeDetails(map, graph, node) : null), [map, graph, node]);
  const edgeInfo = useMemo(() => (edge ? edgeDetails(map, edge) : null), [map, edge]);

  if (edge && edgeInfo) {
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    return (
      <aside className="inspector" aria-label="Details">
        <section className="panel">
          <p className="eyebrow">Connection · {edge.kind}</p>
          <h2 className="panel-title">
            {from?.name} → {to?.name}
          </h2>
          <p className="body">
            {edge.traces.length > 0
              ? `${edge.hops} hop${edge.hops === 1 ? "" : "s"} in ${edge.traces.length} trace${edge.traces.length === 1 ? "" : "s"}.`
              : "Declared in the map; no trace uses it yet."}
          </p>
          <div className="chips">
            {from ? (
              <button type="button" className="chip" onClick={() => onSelect(from.id)}>
                <KindIcon name={iconKey(from.type, from.kind)} size={13} /> {from.name}
              </button>
            ) : null}
            {to ? (
              <button type="button" className="chip" onClick={() => onSelect(to.id)}>
                <KindIcon name={iconKey(to.type, to.kind)} size={13} /> {to.name}
              </button>
            ) : null}
          </div>
          <Links title="Processes" items={edgeInfo.processes} onOpen={onOpenProcess} />
          <Links title="Traces" items={edgeInfo.traces} onOpen={onOpenTrace} />
        </section>
      </aside>
    );
  }

  if (node && details) {
    const entity = entityOf(map, node);
    const summary = node.type === "system" ? map.project.description : entity && "summary" in entity ? entity.summary : undefined;
    const paths = entity && "paths" in entity ? entity.paths ?? [] : [];
    const runtime = entity && "runtime" in entity ? entity.runtime : undefined;
    const tech = entity && "tech" in entity ? entity.tech : undefined;
    const components = node.type === "module" && entity && "components" in entity ? entity.components ?? [] : [];
    const inbound = groupByKind(details.inbound);
    const outbound = groupByKind(details.outbound);
    return (
      <aside className="inspector" aria-label="Details">
        <section className="panel">
          <p className={`eyebrow tone-text-${tone(node)}`}>
            <KindIcon name={iconKey(node.type, node.kind)} size={14} />
            {node.type === "system" ? "The system" : KIND_NAMES[node.type === "container" ? node.kind : node.type === "actor" ? node.kind : node.type] ?? node.kind}
            {node.collapsed ? " · neighbour" : ""}
          </p>
          <h2 className="panel-title">{node.name}</h2>
          {tech || runtime ? <p className="muted mono">{[tech, runtime].filter(Boolean).join(" · ")}</p> : null}
          {summary ? <p className="body">{summary}</p> : null}
          {node.drill ? (
            <button type="button" className="btn btn-quiet btn-drill" onClick={() => onNavigate(node.drill!.level, node.drill!.focus)}>
              Open: {LEVEL_NAMES[node.drill.level].toLowerCase()} {node.drill.level === 1 ? "" : "inside"} ›
            </button>
          ) : null}
          {paths.length ? (
            <>
              <h3 className="subhead">Where the code lives</h3>
              <ul className="code-list">
                {paths.map((p) => (
                  <CodeRef key={p} root={root} value={p} />
                ))}
              </ul>
            </>
          ) : null}
          {components.length ? (
            <>
              <h3 className="subhead">Key parts</h3>
              <ul className="code-list">
                {components.map((c) => (
                  <li key={`${c.kind}:${c.name}`} className="component-row">
                    <span className="component-kind">{c.kind}</span>
                    <span className="component-name">{c.name}</span>
                    {c.code ? <code className="small">{c.code}</code> : null}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </section>

        {inbound.length || outbound.length ? (
          <section className="panel">
            {[
              ["Calls in", inbound, (e: ArchEdge) => e.from],
              ["Calls out", outbound, (e: ArchEdge) => e.to],
            ].map(([title, groups, other]) =>
              (groups as Array<[string, ArchEdge[]]>).length ? (
                <div key={title as string}>
                  <h3 className="subhead">{title as string}</h3>
                  <ul className="edge-list">
                    {(groups as Array<[string, ArchEdge[]]>).flatMap(([kind, list]) =>
                      list.map((e) => {
                        const o = byId.get((other as (e: ArchEdge) => string)(e));
                        return (
                          <li key={e.id}>
                            <button type="button" className="edge-row" onClick={() => o && onSelect(o.id)}>
                              <span className={`edge-kind fam-dot-${kind}`}>{kind}</span>
                              <span className="edge-other">{o?.name ?? "?"}</span>
                              <span className="muted small">{e.traces.length}</span>
                            </button>
                          </li>
                        );
                      }),
                    )}
                  </ul>
                </div>
              ) : null,
            )}
          </section>
        ) : null}

        <section className="panel">
          <Links title="Processes that touch this" items={details.processes} onOpen={onOpenProcess} />
          <Links title="Traces" items={details.traces} onOpen={onOpenTrace} />
          {details.entries.length ? (
            <>
              <h3 className="subhead">
                Entry points here <span className="count">{details.entries.length}</span>
              </h3>
              <ul className="entry-list">
                {details.entries.slice(0, 50).map((e) => (
                  <li key={`${e.kind}:${e.name}`}>
                    <span className="entry-kind">{e.kind}</span>
                    <code>{e.name}</code>
                    {e.ignored ? <span className="muted small">ignored</span> : null}
                  </li>
                ))}
                {details.entries.length > 50 ? <li className="muted small">and {details.entries.length - 50} more</li> : null}
              </ul>
            </>
          ) : null}
          {details.processes.length === 0 && details.traces.length === 0 && details.entries.length === 0 ? (
            <p className="body muted">No trace passes through this box yet.</p>
          ) : null}
        </section>
      </aside>
    );
  }

  const covered = map.inventory.filter((e) => e.ignored || map.traces.some((t) => t.covers.some((c) => c.kind === e.kind && c.name.toLowerCase() === e.name.toLowerCase()) || (t.entry && t.entry.kind === e.kind && t.entry.name.toLowerCase() === e.name.toLowerCase()))).length;
  return (
    <aside className="inspector" aria-label="Details">
      <section className="panel panel-hint">
        <p className="eyebrow">Level {graph.level} · {LEVEL_NAMES[graph.level]}</p>
        <h2 className="panel-title">{map.project.name}</h2>
        <p className="body">{LEVEL_HELP[graph.level]}</p>
        <dl className="stats">
          <div><dt>Containers</dt><dd>{map.containers.length}</dd></div>
          <div><dt>Domains</dt><dd>{map.domains.length}</dd></div>
          <div><dt>Modules</dt><dd>{map.modules.length}</dd></div>
          <div><dt>Traces</dt><dd>{map.traces.length}</dd></div>
          <div><dt>Processes</dt><dd>{map.processes.length}</dd></div>
          <div><dt>Coverage</dt><dd>{covered}/{map.inventory.length}</dd></div>
        </dl>
        <ul className="shortcut-list">
          <li>Click a box to focus it and its connections</li>
          <li>Double-click (or <kbd>Enter</kbd> twice) to open it</li>
          <li><kbd>Backspace</kbd> up a level, <kbd>Esc</kbd> clear</li>
          <li><kbd>+</kbd> <kbd>-</kbd> <kbd>0</kbd> zoom and fit</li>
          <li>Hover a line to see the traces on it</li>
        </ul>
      </section>
    </aside>
  );
}

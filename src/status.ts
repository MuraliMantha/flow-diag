import { MIGRATION_NOTE } from "./shared/migrate.js";
import { DECISION_TARGET, decisionLinks, missingRefusal } from "./shared/quality.js";
import { codeInLabel, entryKey, type FlowMap, type InventoryEntry } from "./shared/schema.js";

/**
 * Where a mapping run stands: which phase is complete, what is left, and
 * what to do next. Shared by `get_status` and the write tools' responses.
 */

export const PHASES = ["context", "containers", "domains", "modules", "inventory", "traces", "processes"] as const;
export type Phase = (typeof PHASES)[number];

export interface PhaseState {
  phase: Phase;
  done: boolean;
  detail: string;
}

export interface Coverage {
  total: number;
  covered: number;
  ignored: number;
  areas: Array<{ area: string; total: number; covered: number }>;
  uncovered: InventoryEntry[];
}

export function coverage(map: FlowMap): Coverage {
  const covered = new Set(map.traces.flatMap((t) => t.covers.map(entryKey)));
  const byArea = new Map<string, { total: number; covered: number }>();
  const uncovered: InventoryEntry[] = [];
  let ignored = 0;
  for (const e of map.inventory) {
    const area = e.area ?? "Other";
    const row = byArea.get(area) ?? { total: 0, covered: 0 };
    row.total += 1;
    const isCovered = covered.has(entryKey(e)) || !!e.ignored;
    if (e.ignored) ignored += 1;
    if (isCovered) row.covered += 1;
    else uncovered.push(e);
    byArea.set(area, row);
  }
  return {
    total: map.inventory.length,
    covered: map.inventory.length - uncovered.length,
    ignored,
    areas: [...byArea].map(([area, row]) => ({ area, ...row })).sort((a, b) => a.area.localeCompare(b.area)),
    uncovered,
  };
}

const fromMigration = (summary: string) => summary.startsWith(MIGRATION_NOTE);

/** Ids of traces that no process links to. */
export function tracesWithoutProcess(map: FlowMap): string[] {
  const linked = new Set(map.processes.flatMap((p) => [...(p.traces ?? []), ...p.nodes.flatMap((n) => (n.implementedBy ?? []).map((r) => r.trace))]));
  return map.traces.filter((t) => !linked.has(t.id)).map((t) => t.id);
}

export function phases(map: FlowMap): PhaseState[] {
  const cov = coverage(map);
  const placeholderActors = map.actors.filter((a) => fromMigration(a.summary));
  const migratedDomains = new Set(map.domains.filter((d) => fromMigration(d.summary)).map((d) => d.id));
  const ungrouped = map.modules.filter((m) => migratedDomains.has(m.domain));
  const noProcess = tracesWithoutProcess(map);
  const processesWithoutTraces = map.processes.filter((p) => (p.traces ?? []).length === 0);

  return [
    {
      phase: "context",
      done: map.actors.length > 0 && placeholderActors.length === 0,
      detail:
        map.actors.length === 0
          ? "No actors yet: save every human role, scheduler and third party that calls in."
          : placeholderActors.length > 0
            ? `${placeholderActors.length} placeholder actor(s) from the upgrade (${placeholderActors.map((a) => a.id).join(", ")}): replace them with the real roles and callers.`
            : `${map.actors.length} actors.`,
    },
    {
      phase: "containers",
      done: map.containers.length >= 2,
      detail:
        map.containers.length >= 2
          ? `${map.containers.length} containers (${map.containers.filter((c) => c.kind === "external" || c.external).length} external).`
          : "Save every deployable or runnable unit: frontends, API servers, workers per queue, schedulers, realtime servers, databases, caches, brokers, storage, and third-party services.",
    },
    {
      phase: "domains",
      done: map.domains.length > 0 && migratedDomains.size === 0,
      detail:
        map.domains.length === 0
          ? "No domains yet: group the code into 7-15 business domains."
          : ungrouped.length > 0
            ? `Needs regrouping: ${ungrouped.length} module(s) are in placeholder domain(s) ${[...migratedDomains].join(", ")}. Move them into 7-15 real business domains, then delete the placeholders.`
            : migratedDomains.size > 0
              ? `Placeholder domain(s) from the upgrade are now empty: delete them (delete section "domains", ids ${[...migratedDomains].map((d) => `'${d}'`).join(", ")}).`
              : `${map.domains.length} domains.`,
    },
    {
      phase: "modules",
      done: map.modules.length > 0,
      detail: map.modules.length > 0 ? `${map.modules.length} modules.` : "Save one module per real app or package, with domain, container and paths.",
    },
    {
      phase: "inventory",
      done: map.inventory.length > 0,
      detail:
        map.inventory.length > 0
          ? `${map.inventory.length} entry points (${cov.ignored} ignored).`
          : "List every page, endpoint, task, schedule, webhook, consumer, command and signal with save_inventory, one area at a time.",
    },
    {
      phase: "traces",
      done: map.inventory.length > 0 && cov.uncovered.length === 0,
      detail: `Coverage ${cov.covered}/${cov.total}${cov.uncovered.length > 0 ? `: ${cov.uncovered.length} entry point(s) not covered by a trace yet` : ""}.`,
    },
    {
      phase: "processes",
      done: map.processes.length > 0 && noProcess.length === 0,
      detail:
        map.processes.length === 0
          ? `No business processes yet (${map.traces.length} traces to explain).`
          : `${map.processes.length} processes; ${noProcess.length} trace(s) not linked to any process${processesWithoutTraces.length ? `; ${processesWithoutTraces.length} process(es) link to no trace` : ""}.`,
    },
  ];
}

/** Non-fatal problems worth fixing. */
export function lint(map: FlowMap): string[] {
  const warnings: string[] = [];
  const unverified = map.traces.filter((t) => !t.steps.some((s) => s.confidence === "verified"));
  if (unverified.length) warnings.push(`${unverified.length} trace(s) have no verified step: ${unverified.slice(0, 8).map((t) => t.id).join(", ")}${unverified.length > 8 ? ", ..." : ""}`);
  const allCall = map.traces.filter((t) => t.steps.filter((s) => s.from !== s.to).length > 0 && t.steps.every((s) => s.from === s.to || s.kind === "call"));
  if (allCall.length) warnings.push(`${allCall.length} trace(s) use only 'call' hops; set http, queue, webhook, db... where a hop crosses a boundary`);
  const noEntry = map.traces.filter((t) => !t.entry);
  if (noEntry.length) warnings.push(`${noEntry.length} trace(s) have no entry point: ${noEntry.slice(0, 8).map((t) => t.id).join(", ")}`);
  const domainIds = new Set(map.domains.map((d) => d.id));
  const looseAreas = [...new Set(map.traces.map((t) => t.area).filter((a) => !domainIds.has(a)))];
  if (looseAreas.length && map.domains.length > 0) warnings.push(`trace area(s) that are not domain ids: ${looseAreas.slice(0, 10).join(", ")}; use the domain id so traces group under their domain`);
  const realDomains = map.domains.filter((d) => !fromMigration(d.summary)).length;
  if (map.modules.length >= 10 && realDomains > 0 && (realDomains < 7 || realDomains > 15)) {
    warnings.push(`${realDomains} domains; 7-15 is easiest to read for a project with ${map.modules.length} modules`);
  }
  const twice = map.traces.flatMap((t) => t.steps.flatMap((s, i) => (s.code && new Set(s.code).size < s.code.length ? [`${t.id} step ${i + 1}`] : [])));
  if (twice.length) warnings.push(`${twice.length} step(s) list the same line twice (an old link repair could do this): read the code again and save the trace with the right lines: ${twice.slice(0, 12).join(", ")}${twice.length > 12 ? ", ..." : ""}`);
  const links = decisionLinks(map);
  if (links.percent < DECISION_TARGET) warnings.push(`${links.linked} of ${links.total} decisions are linked to code (${links.percent}%, aim for ${DECISION_TARGET}%). Set implementedBy to the step whose code decides: ${links.missing.slice(0, 8).map((m) => `${m.process}/${m.node}`).join(", ")}${links.missing.length > 8 ? ", ..." : ""}`);
  const unanswered = map.processes.filter((p) => missingRefusal(map, p));
  if (unanswered.length) warnings.push(`${unanswered.length} process(es) involve payment, sign-in, permission or an outside service but have no failure end. What happens when this is refused? ${unanswered.slice(0, 8).map((p) => p.id).join(", ")}${unanswered.length > 8 ? ", ..." : ""}`);
  const camel = /\b[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]+)+\b/;
  for (const p of map.processes) {
    for (const n of p.nodes) {
      if (!codeInLabel(n.label) && camel.test(n.label)) {
        warnings.push(`process ${p.id} node ${n.id}: '${n.label}' looks like a class name; fine for brand names (PayPal), otherwise use plain words`);
      }
    }
  }
  return warnings;
}

export interface Status {
  phases: PhaseState[];
  coverage: Coverage;
  next: string;
  warnings: string[];
  tracesWithoutProcess: string[];
  processesWithoutTraces: string[];
}

export function status(map: FlowMap): Status {
  const ps = phases(map);
  const first = ps.find((p) => !p.done);
  return {
    phases: ps,
    coverage: coverage(map),
    next: first ? `Phase ${PHASES.indexOf(first.phase) + 1} (${first.phase}): ${first.detail}` : "All phases complete. Run check_refs, then open_map.",
    warnings: lint(map),
    tracesWithoutProcess: tracesWithoutProcess(map),
    processesWithoutTraces: map.processes.filter((p) => (p.traces ?? []).length === 0).map((p) => p.id),
  };
}

/** One-line remaining-work note for write responses. */
export function nextHint(map: FlowMap): string {
  return status(map).next;
}

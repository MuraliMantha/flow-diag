import {
  closest,
  entryKey,
  LIMITS,
  type Actor,
  type Container,
  type Domain,
  type Edge,
  type EntryRef,
  type FlowMap,
  type InventoryEntry,
  type MapModule,
  type Process,
  type Trace,
} from "./shared/schema.js";
import { missingRefusal, titlesSlipped, tooManyCore } from "./shared/quality.js";
import { codeInPlain, plainAdvice } from "./shared/plain.js";

/**
 * Pure edits on a map. Each returns the next map plus what changed, or throws
 * `OpError` with messages that tell the agent how to fix the request. The
 * MCP layer validates the result as a whole before anything is written, so a
 * write either fully applies or fully rejects.
 */

export class OpError extends Error {
  constructor(public readonly errors: string[]) {
    super(errors.join("\n"));
  }
}

export interface Change {
  map: FlowMap;
  added: string[];
  updated: string[];
  warnings: string[];
}

const PLAIN = ["plainName", "plain", "detail", "why", "importance"] as const;

/** An update that says nothing about the plain text keeps what was written before. */
function keepPlain<T extends object>(before: T | undefined, now: T): T {
  if (!before) return now;
  const old = before as Record<string, unknown>;
  const kept = PLAIN.filter((k) => old[k] !== undefined && (now as Record<string, unknown>)[k] === undefined);
  return kept.length ? { ...now, ...Object.fromEntries(kept.map((k) => [k, old[k]])) } : now;
}

function upsertById<T extends { id: string }>(
  current: T[],
  incoming: T[] | undefined,
  label: string,
  added: string[],
  updated: string[],
): T[] {
  if (!incoming || incoming.length === 0) return current;
  const next = [...current];
  const at = new Map(next.map((x, i) => [x.id, i]));
  const seen = new Set<string>();
  for (const item of incoming) {
    if (seen.has(item.id)) throw new OpError([`${label} '${item.id}' appears twice in this request`]);
    seen.add(item.id);
    const i = at.get(item.id);
    if (i === undefined) {
      at.set(item.id, next.length);
      next.push(item);
      added.push(`${label} ${item.id}`);
    } else {
      const kept = keepPlain(next[i]!, item);
      if (JSON.stringify(next[i]) === JSON.stringify(kept)) continue;
      next[i] = kept;
      updated.push(`${label} ${item.id}`);
    }
  }
  return next;
}

// --- architecture --------------------------------------------------------------

export interface ArchitectureInput {
  actors?: Actor[];
  containers?: Container[];
  domains?: Domain[];
  modules?: MapModule[];
  edges?: Edge[];
  force?: boolean;
  reason?: string;
}

export function saveArchitecture(map: FlowMap, input: ArchitectureInput): Change {
  const added: string[] = [];
  const updated: string[] = [];
  const next: FlowMap = {
    ...map,
    actors: upsertById(map.actors, input.actors, "actor", added, updated),
    containers: upsertById(map.containers, input.containers, "container", added, updated),
    domains: upsertById(map.domains, input.domains, "domain", added, updated),
    modules: upsertById(map.modules, input.modules, "module", added, updated),
  };

  // Edges have no id: one per (from, to, kind).
  if (input.edges && input.edges.length > 0) {
    const edges = [...map.edges];
    const key = (e: Edge) => `${e.from}>${e.to}:${e.kind}`;
    const at = new Map(edges.map((e, i) => [key(e), i]));
    for (const e of input.edges) {
      const i = at.get(key(e));
      if (i === undefined) {
        at.set(key(e), edges.length);
        edges.push(e);
        added.push(`edge ${key(e)}`);
      } else if (JSON.stringify(edges[i]) !== JSON.stringify(e)) {
        edges[i] = e;
        updated.push(`edge ${key(e)}`);
      }
    }
    next.edges = edges;
  }

  const warnings: string[] = [];
  if (next.domains.length > LIMITS.domainsSoft) {
    if (!input.force) {
      throw new OpError([
        `This would make ${next.domains.length} domains; more than ${LIMITS.domainsSoft} is too many to read. Merge closely related apps into 7-15 business domains (e.g. users + rbac + locations -> "Identity & Access"). If the project really needs more, pass force: true with a reason.`,
      ]);
    }
    if (!input.reason?.trim()) throw new OpError(["force: true needs a reason explaining why the project needs this many domains"]);
    warnings.push(`Forced ${next.domains.length} domains: ${input.reason.trim()}`);
  }
  return { map: next, added, updated, warnings };
}

// --- inventory -----------------------------------------------------------------

export function saveInventory(map: FlowMap, entries: InventoryEntry[], replaceArea?: string): Change {
  const added: string[] = [];
  const updated: string[] = [];
  const incoming = new Map<string, InventoryEntry>();
  for (const e of entries) {
    const key = entryKey(e);
    if (incoming.has(key)) throw new OpError([`${e.kind} '${e.name}' appears twice in this request`]);
    incoming.set(key, e);
  }

  let inventory = [...map.inventory];
  const removed: string[] = [];
  if (replaceArea?.trim()) {
    const area = replaceArea.trim().toLowerCase();
    inventory = inventory.filter((e) => {
      const keep = (e.area ?? "").toLowerCase() !== area || incoming.has(entryKey(e));
      if (!keep) removed.push(`${e.kind} ${e.name}`);
      return keep;
    });
  }
  const at = new Map(inventory.map((e, i) => [entryKey(e), i]));
  for (const [key, e] of incoming) {
    const i = at.get(key);
    if (i === undefined) {
      at.set(key, inventory.length);
      inventory.push(e);
      added.push(`${e.kind} ${e.name}`);
    } else {
      // Keep an existing 'ignored' mark unless the request sets one.
      const merged = { ...keepPlain(inventory[i], e), ...(e.ignored || !inventory[i]!.ignored ? {} : { ignored: inventory[i]!.ignored }) };
      if (JSON.stringify(inventory[i]) !== JSON.stringify(merged)) {
        inventory[i] = merged;
        updated.push(`${e.kind} ${e.name}`);
      }
    }
  }

  // Removing entries must not leave traces pointing at nothing.
  const left = new Set(inventory.map(entryKey));
  const traces = map.traces.map((t) => ({
    ...t,
    covers: t.covers.filter((c) => left.has(entryKey(c))),
    ...(t.entry && !left.has(entryKey(t.entry)) ? { entry: undefined } : {}),
  }));
  const warnings = removed.length > 0 ? [`Removed ${removed.length} entr${removed.length === 1 ? "y" : "ies"} no longer in '${replaceArea}': ${removed.slice(0, 10).join(", ")}${removed.length > 10 ? ", ..." : ""}`] : [];
  return { map: { ...map, inventory, traces: traces.map(stripUndefined) }, added, updated, warnings };
}

function stripUndefined<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

export function ignoreEntries(map: FlowMap, refs: Array<string | EntryRef>, reason: string): Change {
  const resolved = refs.map((r) => resolveEntry(map, r, "entries"));
  const keys = new Set(resolved.map(entryKey));
  const updated: string[] = [];
  const inventory = map.inventory.map((e) => {
    if (!keys.has(entryKey(e))) return e;
    if (e.ignored?.reason === reason) return e;
    updated.push(`${e.kind} ${e.name}`);
    return { ...e, ignored: { reason } };
  });
  return { map: { ...map, inventory }, added: [], updated, warnings: [] };
}

/** Find an inventory entry by {kind, name} or by name alone (case-insensitive). */
export function resolveEntry(map: FlowMap, ref: string | EntryRef, where: string, addHint = true): EntryRef {
  if (typeof ref !== "string") {
    const hit = map.inventory.find((e) => entryKey(e) === entryKey(ref));
    if (hit) return { kind: hit.kind, name: hit.name };
    throw new OpError([missingEntry(map, ref.name, where, addHint, ref.kind)]);
  }
  const name = ref.trim().toLowerCase();
  const hits = map.inventory.filter((e) => e.name.trim().toLowerCase() === name);
  if (hits.length === 1) return { kind: hits[0]!.kind, name: hits[0]!.name };
  if (hits.length > 1) {
    throw new OpError([`${where}: '${ref}' matches ${hits.length} inventory entries (${hits.map((h) => h.kind).join(", ")}); pass { "kind": ..., "name": "${ref}" }`]);
  }
  throw new OpError([missingEntry(map, ref, where, addHint)]);
}

function missingEntry(map: FlowMap, name: string, where: string, addHint: boolean, kind?: string): string {
  const near = closest(name.toLowerCase(), map.inventory.map((e) => e.name.toLowerCase()));
  return `${where}: ${kind ? `${kind} ` : ""}'${name}' is not in the inventory${near.length ? `; did you mean ${near.map((n) => `'${n}'`).join(" or ")}?` : ""}${addHint ? ". Add it with save_inventory first." : ""}`;
}

// --- traces --------------------------------------------------------------------

export type TraceInput = Omit<Trace, "covers" | "entry"> & {
  entry: string | EntryRef;
  covers?: Array<string | EntryRef>;
};

export function phaseGateForTrace(map: FlowMap): string | null {
  const missing: string[] = [];
  if (map.actors.length < 1) missing.push("at least 1 actor");
  if (map.containers.length < 2) missing.push("at least 2 containers");
  if (map.domains.length < 1) missing.push("at least 1 domain");
  return missing.length
    ? `Traces come after the architecture. Save ${missing.join(", ")} with save_architecture first (phases 1-4), then the inventory, then traces.`
    : null;
}

export function saveTrace(map: FlowMap, input: TraceInput): Change {
  const gate = phaseGateForTrace(map);
  if (gate) throw new OpError([gate]);
  const errors: string[] = [];
  const tryResolve = (r: string | EntryRef, where: string): EntryRef | null => {
    try {
      return resolveEntry(map, r, where);
    } catch (err) {
      if (err instanceof OpError) errors.push(...err.errors);
      else throw err;
      return null;
    }
  };
  const entry = tryResolve(input.entry, "trace.entry");
  const covers: EntryRef[] = [];
  const seen = new Set<string>();
  for (const [i, c] of [input.entry, ...(input.covers ?? [])].entries()) {
    const ref = i === 0 ? entry : tryResolve(c, `trace.covers[${i - 1}]`);
    if (ref && !seen.has(entryKey(ref))) {
      seen.add(entryKey(ref));
      covers.push(ref);
    }
  }
  if (errors.length > 0) throw new OpError(errors);

  const old = map.traces.find((t) => t.id === input.id);
  // A step that still does the same keeps its plain sentence.
  const steps = input.steps.map((s) => keepPlain(old?.steps.find((o) => o.action === s.action && o.label === s.label), s));
  const trace: Trace = { ...input, steps, entry: entry!, covers };
  const at = map.traces.findIndex((t) => t.id === trace.id);
  const traces = [...map.traces];
  const added: string[] = [];
  const updated: string[] = [];
  if (at === -1) {
    traces.push(trace);
    added.push(`trace ${trace.id}`);
  } else if (JSON.stringify(traces[at]) !== JSON.stringify(trace)) {
    traces[at] = trace;
    updated.push(`trace ${trace.id}`);
  }

  const warnings: string[] = [];
  const verified = trace.steps.filter((s) => s.confidence === "verified").length;
  if (verified === 0) warnings.push(`trace ${trace.id} has 0 verified steps; read the code and cite it where you can`);
  const hops = trace.steps.filter((s) => s.from !== s.to);
  if (hops.length > 0 && hops.every((s) => s.kind === "call")) {
    warnings.push(`trace ${trace.id}: every hop is 'call'; use http, queue, webhook, db... where the hop crosses a boundary`);
  }
  if (titlesSlipped(trace.steps)) warnings.push(`trace ${trace.id}: most step titles (label) name what the step before or after does. A title names what its own step does, not what the previous step passed on; move them by one`);
  return { map: { ...map, traces }, added, updated, warnings };
}

// --- processes -------------------------------------------------------------------

export function saveProcess(map: FlowMap, process: Process): Change {
  const area = process.area.toLowerCase();
  if (!map.traces.some((t) => t.area.toLowerCase() === area)) {
    const areas = [...new Set(map.traces.map((t) => t.area))];
    throw new OpError([
      `Processes come after traces. There is no trace in area '${process.area}' yet; trace its entry points with save_trace first${areas.length ? ` (areas with traces: ${areas.slice(0, 12).join(", ")})` : ""}.`,
    ]);
  }
  // A process lists every trace its nodes point at.
  const linked = new Set(process.traces ?? []);
  for (const n of process.nodes) for (const ref of n.implementedBy ?? []) linked.add(ref.trace);
  const at = map.processes.findIndex((p) => p.id === process.id);
  const old = map.processes[at];
  // A box that still says the same keeps its plain explanation.
  const nodes = process.nodes.map((n) => keepPlain(old?.nodes.find((o) => o.id === n.id && o.label === n.label), n));
  const full: Process = keepPlain(old, { ...process, nodes, ...(linked.size > 0 ? { traces: [...linked] } : {}) });

  const processes = [...map.processes];
  const added: string[] = [];
  const updated: string[] = [];
  if (at === -1) {
    processes.push(full);
    added.push(`process ${full.id}`);
  } else if (JSON.stringify(processes[at]) !== JSON.stringify(full)) {
    processes[at] = full;
    updated.push(`process ${full.id}`);
  }
  const warnings: string[] = [];
  if (!process.nodes.some((n) => (n.implementedBy ?? []).length > 0)) {
    warnings.push(`process ${full.id} links to no trace steps; set implementedBy on its steps so readers can open "How it works"`);
  }
  const refused = missingRefusal(map, full);
  if (refused) warnings.push(`process ${full.id} involves ${refused} but has no 'failure' end. What happens when this is refused? Read the code and add it`);
  else if (!process.nodes.some((n) => n.type === "failure") && process.nodes.some((n) => n.type === "decision")) {
    warnings.push(`process ${full.id} has a decision but no 'failure' end; add what happens when it goes wrong`);
  }
  // A failure right after a linked decision is explained by that code.
  const told = new Set(full.nodes.filter((n) => n.implementedBy?.length).flatMap((n) => (n.next ?? []).map((x) => (typeof x === "string" ? x : x.to))));
  const loose = full.nodes.filter((n) => (n.type === "decision" || (n.type === "failure" && !told.has(n.id))) && !n.implementedBy?.length);
  if (loose.length) warnings.push(`process ${full.id}: link the code that decides or refuses (implementedBy) for: ${loose.map((n) => n.id).join(", ")}`);
  const next = { ...map, processes };
  if (full.importance === 1) warnings.push(...tooManyCore(next, new Set([full.actor])));
  return { map: next, added, updated, warnings };
}

// --- delete ----------------------------------------------------------------------

export const DELETE_SECTIONS = ["actors", "containers", "domains", "modules", "edges", "traces", "processes", "inventory"] as const;
export type DeleteSection = (typeof DELETE_SECTIONS)[number];

/**
 * Remove items. Refuses while something still needs them. With `cascade`,
 * optional references (edges, inventory placement, process links, coverage)
 * are removed too; required ones (a module's domain or container, a trace
 * step's boxes, a process actor) always have to be re-pointed first.
 */
export function deleteItems(map: FlowMap, section: DeleteSection, ids: string[], cascade = false): Change {
  const gone = new Set(section === "inventory" ? ids.map((r) => entryKey(resolveEntry(map, r, "ids", false))) : ids);
  const required: string[] = [];
  const optional: string[] = [];
  const isGone = (id: string | undefined) => id !== undefined && gone.has(id);

  if (section !== "inventory" && section !== "edges") {
    const existing = new Set((map[section] as Array<{ id: string }>).map((x) => x.id));
    const missing = ids.filter((id) => !existing.has(id));
    if (missing.length) throw new OpError(missing.map((id) => `${section}: no item with id '${id}'${closest(id, existing).length ? `; did you mean ${closest(id, existing).map((c) => `'${c}'`).join(" or ")}?` : ""}`));
  }

  if (section === "domains") map.modules.forEach((m) => isGone(m.domain) && required.push(`module ${m.id} is in domain ${m.domain}`));
  if (section === "containers") {
    map.modules.forEach((m) => isGone(m.container) && required.push(`module ${m.id} runs in ${m.container}`));
    map.domains.forEach((d) => d.containers.some(isGone) && optional.push(`domain ${d.id} lists it`));
  }
  if (section === "actors" || section === "containers" || section === "modules") {
    map.traces.forEach((t) =>
      t.steps.forEach((s, i) => (isGone(s.from) || isGone(s.to)) && required.push(`trace ${t.id} step ${i + 1} uses it`)),
    );
    map.edges.forEach((e) => (isGone(e.from) || isGone(e.to)) && optional.push(`edge ${e.from} -> ${e.to}`));
    map.inventory.forEach((e) => (isGone(e.container) || isGone(e.module)) && optional.push(`inventory ${e.kind} ${e.name} is placed in it`));
  }
  if (section === "actors") {
    map.processes.forEach((p) => {
      if (isGone(p.actor)) required.push(`process ${p.id} is started by it`);
      p.nodes.forEach((n) => isGone(n.actor) && optional.push(`process ${p.id} node ${n.id} lane`));
    });
  }
  if (section === "traces") {
    map.processes.forEach((p) => {
      if ((p.traces ?? []).some(isGone) || p.nodes.some((n) => (n.implementedBy ?? []).some((r) => isGone(r.trace)))) {
        optional.push(`process ${p.id} links to it`);
      }
    });
  }
  if (section === "inventory") {
    map.traces.forEach((t) => {
      if (t.covers.some((c) => gone.has(entryKey(c))) || (t.entry && gone.has(entryKey(t.entry)))) optional.push(`trace ${t.id} covers it`);
    });
  }

  if (required.length > 0) {
    throw new OpError([`Cannot delete: ${required.slice(0, 15).join("; ")}${required.length > 15 ? `; and ${required.length - 15} more` : ""}. Re-point or delete those first.`]);
  }
  if (optional.length > 0 && !cascade) {
    throw new OpError([`Still referenced: ${optional.slice(0, 15).join("; ")}${optional.length > 15 ? `; and ${optional.length - 15} more` : ""}. Pass cascade: true to remove those references too.`]);
  }

  let next: FlowMap = { ...map };
  const removed: string[] = [];
  if (section === "inventory") {
    next.inventory = map.inventory.filter((e) => !gone.has(entryKey(e)) || (removed.push(`${e.kind} ${e.name}`), false));
    next.traces = map.traces.map((t) =>
      stripUndefined({
        ...t,
        covers: t.covers.filter((c) => !gone.has(entryKey(c))),
        entry: t.entry && gone.has(entryKey(t.entry)) ? undefined : t.entry,
      }),
    );
  } else if (section === "edges") {
    next.edges = map.edges.filter((e) => !ids.includes(`${e.from}>${e.to}:${e.kind}`) || (removed.push(`edge ${e.from}>${e.to}:${e.kind}`), false));
  } else {
    (next as Record<string, unknown>)[section] = (map[section] as Array<{ id: string }>).filter((x) => !gone.has(x.id) || (removed.push(`${section.slice(0, -1)} ${x.id}`), false));
  }
  // Trace and box ids live in different namespaces, so only box deletions touch box references.
  const boxSection = section === "actors" || section === "containers" || section === "domains" || section === "modules";
  if (cascade && boxSection) {
    next = {
      ...next,
      edges: next.edges.filter((e) => !isGone(e.from) && !isGone(e.to)),
      domains: next.domains.map((d) => ({ ...d, containers: d.containers.filter((c) => !isGone(c)) })),
      inventory: next.inventory.map((e) =>
        stripUndefined({ ...e, container: isGone(e.container) ? undefined : e.container, module: isGone(e.module) ? undefined : e.module }),
      ),
    };
  }
  if (cascade && (section === "actors" || section === "traces")) {
    next = {
      ...next,
      processes: next.processes.map((p) => ({
        ...p,
        ...(p.traces ? { traces: p.traces.filter((t) => !(section === "traces" && gone.has(t))) } : {}),
        nodes: p.nodes.map((n) =>
          stripUndefined({
            ...n,
            actor: section === "actors" && isGone(n.actor) ? undefined : n.actor,
            implementedBy: n.implementedBy?.filter((r) => !(section === "traces" && gone.has(r.trace))),
          }),
        ),
      })),
    };
  }
  return { map: next, added: [], updated: removed, warnings: [] };
}

// --- plain words -------------------------------------------------------------------

export interface PlainInput {
  project?: { plain?: string; glossary?: Array<{ word: string; meaning: string }> };
  parts?: Array<{ id: string; plainName?: string; plain?: string }>;
  domains?: Array<{ id: string; plain: string }>;
  importance?: Array<{ process: string; importance: number }>;
  nodes?: Array<{ process: string; node: string; label?: string; detail?: string; why?: string }>;
  steps?: Array<{ trace: string; step: number; plain: string }>;
  entries?: Array<{ kind: InventoryEntry["kind"]; name: string; plain: string }>;
}

/** Only the text for readers who do not code. Nothing about the code changes. */
export function savePlain(map: FlowMap, input: PlainInput): Change {
  const errors: string[] = [];
  let count = 0;
  const warnings: string[] = [];
  const said = (where: string, value: string | undefined, kind: "name" | "text" = "text") => {
    if (value === undefined) return;
    count++;
    const code = codeInPlain(value);
    if (code) errors.push(`${where}: contains ${code}; say what happens in everyday words`);
    else warnings.push(...plainAdvice(where, value, kind));
  };
  const next: FlowMap = structuredClone(map);
  if (input.project) {
    said("project.plain", input.project.plain);
    for (const g of input.project.glossary ?? []) said(`glossary '${g.word}'`, g.meaning);
    const words = new Map((next.project.glossary ?? []).map((g) => [g.word.toLowerCase(), g]));
    for (const g of input.project.glossary ?? []) words.set(g.word.toLowerCase(), g);
    if (input.project.plain) next.project.plain = input.project.plain;
    if (words.size) next.project.glossary = [...words.values()];
  }
  const parts = new Map<string, Container | Actor>([...next.actors, ...next.containers].map((x) => [x.id, x]));
  for (const p of input.parts ?? []) {
    const at = parts.get(p.id);
    if (!at) errors.push(`parts: '${p.id}' is no container or actor`);
    said(`part ${p.id} name`, p.plainName, "name");
    said(`part ${p.id}`, p.plain);
    if (at && p.plainName) at.plainName = p.plainName;
    if (at && p.plain) at.plain = p.plain;
  }
  for (const d of input.domains ?? []) {
    const at = next.domains.find((x) => x.id === d.id);
    if (!at) errors.push(`domains: '${d.id}' does not exist`);
    said(`domain ${d.id}`, d.plain);
    if (at) at.plain = d.plain;
  }
  const processes = new Map(next.processes.map((p) => [p.id, p]));
  for (const i of input.importance ?? []) {
    const at = processes.get(i.process);
    if (!at) errors.push(`importance: process '${i.process}' does not exist`);
    else at.importance = i.importance;
    count++;
  }
  for (const n of input.nodes ?? []) {
    const at = processes.get(n.process)?.nodes.find((x) => x.id === n.node);
    const where = `process ${n.process} node ${n.node}`;
    if (!at) errors.push(`${where} does not exist`);
    said(`${where} label`, n.label);
    said(where, n.detail);
    said(`${where} why`, n.why);
    if (at) Object.assign(at, n.label ? { label: n.label } : {}, n.detail ? { detail: n.detail } : {}, n.why ? { why: n.why } : {});
  }
  const traces = new Map(next.traces.map((t) => [t.id, t]));
  for (const s of input.steps ?? []) {
    const at = traces.get(s.trace)?.steps[s.step - 1];
    if (!at) errors.push(`trace ${s.trace} has no step ${s.step}`);
    said(`trace ${s.trace} step ${s.step}`, s.plain);
    if (at) at.plain = s.plain;
  }
  const entries = new Map(next.inventory.map((e) => [entryKey(e), e]));
  for (const e of input.entries ?? []) {
    const at = entries.get(entryKey(e));
    if (!at) errors.push(`entries: ${e.kind} '${e.name}' is not in the inventory`);
    said(`${e.kind} ${e.name}`, e.plain);
    if (at) at.plain = e.plain;
  }
  const core = new Set((input.importance ?? []).filter((i) => i.importance === 1).flatMap((i) => processes.get(i.process)?.actor ?? []));
  if (core.size) warnings.unshift(...tooManyCore(next, core));
  if (errors.length) throw new OpError(errors.slice(0, 40));
  if (!count) throw new OpError(["Nothing to save: pass at least one of project, parts, domains, importance, nodes, steps or entries"]);
  return { map: next, added: [], updated: [`${count} plain text${count === 1 ? "" : "s"}`], warnings: warnings.slice(0, 30) };
}

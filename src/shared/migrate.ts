import type { ContainerKind } from "./model.js";
import type { FlowMap as FlowMapV1, MapModule as ModuleV1 } from "./schema-v1.js";
import {
  entryKey,
  SCHEMA_VERSION,
  type Actor,
  type Container,
  type Domain,
  type EntryRef,
  type FlowMap,
  type InventoryEntry,
  type MapModule,
  type Trace,
  type TraceStep,
} from "./schema.js";

/**
 * v1 → v2 migration. Lossless for v1 data: every module, flow, step, code
 * reference and inventory entry carries over. What v1 cannot express
 * (domains, edge kinds, async hand-offs, processes) is not guessed; it is put
 * in clearly marked placeholders that `get_status` reports as agent work:
 *
 * - feature modules go to the domain `ungrouped`,
 * - core modules that are not obviously infrastructure go to `platform`,
 * - every step becomes a `call` hop,
 * - processes start empty.
 */

export const UNGROUPED_DOMAIN = "ungrouped";
export const PLATFORM_DOMAIN = "platform";
export const MIGRATION_NOTE = "Created by migration from map format v1";

/** Infrastructure recognised from a core module's name and tech, in priority order. */
const INFRA: Array<[ContainerKind, RegExp]> = [
  ["database", /\b(postgres(ql)?|mysql|mariadb|sqlite|mongo(db)?|dynamo(db)?|database|cockroach|supabase db)\b/i],
  ["queue", /\b(rabbitmq|kafka|sqs|sns|nats|broker|pub\/?sub|bullmq queue)\b/i],
  ["cache", /\b(redis|memcached?|valkey|cache)\b/i],
  // Workers before schedulers: "Celery workers + Beat" is mainly a worker.
  ["worker", /\b(celery|workers?|sidekiq|rq|bull|resque|dramatiq|huey|background jobs?)\b/i],
  ["scheduler", /\b(beat|cron|scheduler)\b/i],
  ["realtime", /\b(channels|websockets?|socket\.io|realtime|pusher|ably)\b/i],
  ["storage", /\b(s3|storage|minio|gcs|blob|r2|cdn)\b/i],
  ["service", /\b(api|server|backend|django|drf|express|nest(js)?|fastapi|flask|rails|spring|laravel|graphql|gateway)\b/i],
];

/** "Django app", "npm package": code inside a server, not a server of its own. */
const CODE_UNIT = /\b(app|apps|module|package|library|lib)\b/i;

export function classifyCore(m: Pick<ModuleV1, "name" | "tech">): ContainerKind | null {
  const text = `${m.name} ${m.tech ?? ""}`;
  for (const [kind, re] of INFRA) {
    if (!re.test(text)) continue;
    if (kind === "service" && CODE_UNIT.test(m.tech ?? "")) return null;
    return kind;
  }
  return null;
}

const LIKELY = /\blikely\b|\bprobably\b|\bunconfirmed\b|\bnot confirmed\b/i;

export interface MigrationReport {
  from: 1;
  containers: number;
  modules: number;
  traces: number;
  /** Things the agent should fix next, in plain words. */
  todo: string[];
}

export function migrateV1(v1: FlowMapV1): { map: FlowMap; report: MigrationReport } {
  const containers: Container[] = [];
  const modules: MapModule[] = [];
  const domains: Domain[] = [];
  const actors: Actor[] = [];
  const kindOf = new Map<string, ContainerKind | "module">();

  for (const m of v1.modules) {
    const base = { id: m.id, name: m.name, summary: m.summary, ...(m.paths ? { paths: m.paths } : {}) };
    if (m.layer === "frontend") {
      containers.push({ ...base, kind: "frontend", ...(m.tech ? { tech: m.tech } : {}) });
      kindOf.set(m.id, "frontend");
    } else if (m.layer === "external") {
      containers.push({ ...base, kind: "external", external: true, ...(m.tech ? { tech: m.tech } : {}) });
      kindOf.set(m.id, "external");
    } else if (m.layer === "core") {
      const kind = classifyCore(m);
      if (kind) {
        containers.push({ ...base, kind, ...(m.tech ? { tech: m.tech } : {}) });
        kindOf.set(m.id, kind);
      } else {
        kindOf.set(m.id, "module");
      }
    } else {
      kindOf.set(m.id, "module");
    }
  }

  // Modules need a container to run in: the first service, or a placeholder.
  let host = containers.find((c) => c.kind === "service")?.id;
  const leftovers = v1.modules.filter((m) => kindOf.get(m.id) === "module");
  if (leftovers.length > 0 && !host) {
    host = freeId("app-server", v1.modules.map((m) => m.id));
    containers.push({
      id: host,
      name: "Application server",
      kind: "service",
      summary: `${MIGRATION_NOTE}: the server the modules run in. Rename it and set tech and runtime.`,
    });
  }

  const needPlatform = leftovers.some((m) => m.layer === "core");
  const needUngrouped = leftovers.some((m) => m.layer === "feature");
  const usedIds = new Set([...v1.modules.map((m) => m.id), ...containers.map((c) => c.id)]);
  const platformId = needPlatform ? freeId(PLATFORM_DOMAIN, usedIds) : PLATFORM_DOMAIN;
  usedIds.add(platformId);
  const ungroupedId = needUngrouped ? freeId(UNGROUPED_DOMAIN, usedIds) : UNGROUPED_DOMAIN;
  usedIds.add(ungroupedId);
  if (needPlatform) {
    domains.push({ id: platformId, name: "Platform", summary: `${MIGRATION_NOTE}: shared infrastructure code (auth, API layer...). Regroup into business domains.`, containers: [host!] });
  }
  if (needUngrouped) {
    domains.push({ id: ungroupedId, name: "Ungrouped", summary: `${MIGRATION_NOTE}: feature modules not yet grouped into business domains. Regroup them.`, containers: [host!] });
  }
  for (const m of leftovers) {
    modules.push({
      id: m.id,
      name: m.name,
      summary: m.summary,
      domain: m.layer === "core" ? platformId : ungroupedId,
      container: host!,
      ...(m.tech ? { tech: m.tech } : {}),
      ...(m.paths ? { paths: m.paths } : {}),
    });
  }

  // Who starts each flow, inferred from the first module.
  const actorIdFor = new Map<string, string>();
  const actorFor = (moduleId: string): string => {
    const kind = kindOf.get(moduleId);
    const spec: Actor =
      kind === "external"
        ? { id: "external-caller", name: "Third-party caller", kind: "external", summary: `${MIGRATION_NOTE}: a third party that calls in. Replace with the real caller (e.g. Stripe).` }
        : kind === "worker" || kind === "scheduler"
          ? { id: "scheduler", name: "Scheduler", kind: "system", summary: `${MIGRATION_NOTE}: scheduled or background triggers.` }
          : { id: "user", name: "User", kind: "person", summary: `${MIGRATION_NOTE}: a person using the app. Split into real roles.` };
    const existing = actorIdFor.get(spec.id);
    if (existing) return existing;
    const id = freeId(spec.id, usedIds);
    usedIds.add(id);
    actors.push({ ...spec, id });
    actorIdFor.set(spec.id, id);
    return id;
  };

  // Inventory: keep entries; coverage moves onto the traces.
  const inventory: InventoryEntry[] = (v1.inventory ?? []).map((e) => ({
    kind: e.kind,
    name: e.name,
    ...(e.area ? { area: e.area } : {}),
    ...(e.code ? { code: e.code } : {}),
  }));
  const coversByFlow = new Map<string, EntryRef[]>();
  for (const e of v1.inventory ?? []) {
    for (const f of e.flows ?? []) {
      const list = coversByFlow.get(f) ?? [];
      list.push({ kind: e.kind, name: e.name });
      coversByFlow.set(f, list);
    }
  }

  const traces: Trace[] = v1.flows.map((flow) => {
    let prev = actorFor(flow.steps[0]!.module);
    const steps: TraceStep[] = flow.steps.map((s) => {
      const code = s.code ?? [];
      const likely = code.length === 0 || LIKELY.test(s.action);
      const step: TraceStep = {
        from: prev,
        to: s.module,
        kind: "call",
        async: false,
        label: s.payload ?? s.action.slice(0, 160),
        action: s.action,
        confidence: likely && code.length === 0 ? "likely" : "verified",
        ...(code.length > 0 ? { code } : {}),
      };
      prev = s.module;
      return step;
    });
    const covers = coversByFlow.get(flow.id) ?? [];
    return {
      id: flow.id,
      name: flow.name.slice(0, 100),
      area: flow.area ?? "other",
      ...(covers[0] ? { entry: covers[0] } : {}),
      covers,
      steps,
    };
  });

  const map: FlowMap = {
    schemaVersion: SCHEMA_VERSION,
    project: { ...v1.project },
    actors,
    containers,
    domains,
    modules,
    edges: [],
    processes: [],
    traces,
    inventory,
    ...(v1.generatedAt ? { generatedAt: v1.generatedAt } : {}),
    ...(v1.generator ? { generator: v1.generator } : {}),
  };

  const todo: string[] = [];
  if (needUngrouped) todo.push(`Group the ${leftovers.filter((m) => m.layer === "feature").length} modules in '${ungroupedId}' into 7-15 business domains.`);
  if (needPlatform) todo.push(`Move the modules in '${platformId}' into real domains or containers.`);
  if (actors.length > 0) todo.push("Replace the placeholder actors with the real roles and callers.");
  if (traces.length > 0) todo.push("Set each trace step's real kind (http, queue, webhook, db...) and async flag; migrated steps are all 'call'.");
  todo.push("Write the business processes (none exist in v1).");
  if (traces.some((t) => !t.entry)) todo.push(`Set the entry of ${traces.filter((t) => !t.entry).length} trace(s) that cover no inventory entry.`);

  return {
    map,
    report: { from: 1, containers: containers.length, modules: modules.length, traces: traces.length, todo },
  };
}

function freeId(base: string, taken: Iterable<string>): string {
  const set = new Set(taken);
  if (!set.has(base)) return base;
  for (let i = 2; ; i++) if (!set.has(`${base}-${i}`)) return `${base}-${i}`;
}

/** Every v1 item and where it went, for the lossless check in tests and the CLI. */
export function migrationLosses(v1: FlowMapV1, v2: FlowMap): string[] {
  const losses: string[] = [];
  const v2Boxes = new Map<string, { name: string; summary: string; tech?: string; paths?: string[] }>(
    [...v2.containers, ...v2.modules].map((b) => [b.id, b]),
  );
  for (const m of v1.modules) {
    const b = v2Boxes.get(m.id);
    if (!b) losses.push(`module ${m.id}`);
    else if (b.name !== m.name || b.summary !== m.summary || (b.tech ?? "") !== (m.tech ?? "") || JSON.stringify(b.paths ?? []) !== JSON.stringify(m.paths ?? []))
      losses.push(`module ${m.id} details`);
  }
  const traces = new Map(v2.traces.map((t) => [t.id, t]));
  for (const f of v1.flows) {
    const t = traces.get(f.id);
    if (!t) {
      losses.push(`flow ${f.id}`);
      continue;
    }
    f.steps.forEach((s, i) => {
      const step = t.steps[i];
      if (!step || step.to !== s.module || step.action !== s.action) losses.push(`flow ${f.id} step ${i + 1}`);
      if (JSON.stringify(step?.code ?? []) !== JSON.stringify(s.code ?? [])) losses.push(`flow ${f.id} step ${i + 1} code`);
      if (s.payload && step?.label !== s.payload) losses.push(`flow ${f.id} step ${i + 1} payload`);
    });
  }
  const entries = new Set(v2.inventory.map(entryKey));
  const covered = new Set(v2.traces.flatMap((t) => t.covers.map(entryKey)));
  for (const e of v1.inventory ?? []) {
    if (!entries.has(entryKey(e))) losses.push(`inventory ${e.kind} ${e.name}`);
    else if ((e.flows ?? []).length > 0 && !covered.has(entryKey(e))) losses.push(`coverage of ${e.kind} ${e.name}`);
  }
  return losses;
}

import { z } from "zod";
import { codeInPlain } from "./plain.js";
import {
  ACTOR_KINDS,
  COMPONENT_KINDS,
  CONFIDENCE,
  CONTAINER_KINDS,
  EDGE_KINDS,
  MODULE_KINDS,
  NODE_TYPES,
  SYSTEM_LANE,
  TRIGGER_KINDS,
} from "./model.js";

/**
 * Map format v2 (`.flow-diag/map.json`): the contract between the agent that
 * writes the map and the viewer that draws it. Three linked views:
 *
 *   architecture  actors, containers (L1), domains (L2), modules (L3), edges
 *   process       business flows in plain language, linked to traces
 *   trace         technical hop-by-hop sequences between architecture boxes
 *
 * plus the inventory of entry points that measures coverage. This file is the
 * single source of truth for the shape; `validateMap` adds the cross-reference
 * rules and returns errors that say how to fix them.
 */

export const SCHEMA_VERSION = 2 as const;

export const INVENTORY_KINDS = [
  "page",
  "endpoint",
  "task",
  "schedule",
  "webhook",
  "consumer",
  "command",
  "signal",
  "other",
] as const;
export type InventoryKind = (typeof INVENTORY_KINDS)[number];

export const LIMITS = {
  actors: 50,
  containers: 30,
  domains: 40,
  modules: 300,
  edges: 500,
  traces: 500,
  processes: 300,
  inventory: 5000,
  traceSteps: 60,
  processNodes: 40,
  /** Above this many domains the tools ask the agent to regroup (or force). */
  domainsSoft: 20,
} as const;

export const idSchema = z
  .string()
  .regex(
    /^[a-z0-9][a-z0-9_-]{0,63}$/,
    "use 1-64 lowercase letters, digits, '-' or '_', starting with a letter or digit",
  );

const codeRef = z.string().trim().min(1).max(300);
const text = (max: number) => z.string().trim().min(1).max(max);

// --- architecture ------------------------------------------------------------

export const actorSchema = z.object({
  id: idSchema,
  name: text(60),
  kind: z
    .enum(ACTOR_KINDS)
    .describe("person = a human role; system = a scheduler or cron; external = a third party that calls in (e.g. Stripe webhooks)."),
  summary: text(300).describe("Who they are, in one line."),
  plainName: text(48).optional().describe("Up to 5 plain words, no technology names: 'Main server', 'Background jobs: email'."),
  plain: text(240).optional().describe("One short sentence for a reader who does not code. No code names, addresses or technology names."),
});

export const containerSchema = z.object({
  id: idSchema,
  name: text(60).describe("What runs, e.g. 'Django API', 'Celery worker (io)', 'Postgres'."),
  kind: z.enum(CONTAINER_KINDS),
  tech: z.string().trim().max(80).optional().describe("e.g. 'Django 5 · DRF · ASGI'."),
  runtime: z.string().trim().max(60).optional().describe("Where it runs, e.g. 'AWS ECS', 'Railway', 'Vercel', 'SaaS'."),
  summary: text(600),
  paths: z.array(codeRef).max(20).optional(),
  external: z.boolean().optional().describe("True for third-party systems. Implied by kind 'external'."),
  plainName: text(48).optional().describe("Up to 5 plain words, no technology names: 'Main server', 'Background jobs: email'."),
  plain: text(240).optional().describe("One short sentence for a reader who does not code. No code names, addresses or technology names."),
});

export const domainSchema = z.object({
  id: idSchema,
  name: text(60).describe("A business area, e.g. 'Billing & Catalogue'."),
  summary: text(600).describe("What it covers, and why its modules were grouped together."),
  containers: z.array(idSchema).min(1).max(30).describe("Containers this domain's code runs in."),
  owner: z.string().trim().max(60).optional(),
  plain: text(240).optional().describe("One short sentence for a reader who does not code. No code names, addresses or technology names."),
});

export const componentSchema = z.object({
  name: text(120),
  kind: z.enum(COMPONENT_KINDS),
  code: codeRef.optional(),
});

export const moduleSchema = z.object({
  id: idSchema,
  name: text(60),
  summary: text(600),
  domain: idSchema.describe("Domain id. Every module belongs to a domain."),
  container: idSchema.describe("Container id the module runs in."),
  kind: z.enum(MODULE_KINDS).optional(),
  tech: z.string().trim().max(80).optional().describe("e.g. 'Django app', 'NestJS module'."),
  paths: z.array(codeRef).max(20).optional(),
  components: z.array(componentSchema).max(60).optional(),
});

export const edgeSchema = z.object({
  from: idSchema,
  to: idSchema,
  kind: z.enum(EDGE_KINDS),
  label: z.string().trim().max(80).optional(),
});

// --- inventory -----------------------------------------------------------------

export const entryRefSchema = z.object({
  kind: z.enum(INVENTORY_KINDS),
  name: text(160),
});

export const inventoryEntrySchema = z.object({
  kind: z
    .enum(INVENTORY_KINDS)
    .describe(
      "page = UI route/screen; endpoint = API route; task = background job; schedule = periodic job; webhook = inbound third-party callback; consumer = websocket/queue consumer; command = CLI/management command; signal = event handler; other = anything else a trace can start from.",
    ),
  name: text(160).describe("e.g. 'POST /api/v1/billing/checkout/', '/courses/[slug]', 'send_invoice_email'."),
  area: z.string().trim().min(1).max(40).optional(),
  code: codeRef.optional(),
  container: idSchema.optional(),
  module: idSchema.optional(),
  ignored: z
    .object({ reason: text(120) })
    .optional()
    .describe("Counts as covered without a trace, e.g. { reason: 'health check' }."),
  plain: text(240).optional().describe("One short sentence for a reader who does not code. No code names, addresses or technology names."),
});

/** Inventory entries are identified by kind + name (case-insensitive). */
export const entryKey = (e: { kind: string; name: string }) => `${e.kind} ${e.name.trim().toLowerCase()}`;

// --- traces --------------------------------------------------------------------

export const traceStepSchema = z.object({
  from: idSchema.describe("Actor, container or module id that acts first."),
  to: idSchema.describe("Actor, container or module id that receives and acts. from == to is an internal hop."),
  kind: z.enum(EDGE_KINDS),
  async: z.boolean().describe("True if the caller does not wait (queue, on_commit, a webhook that arrives later)."),
  label: text(160).describe("What crosses the arrow: 'POST /api/v1/billing/checkout/', 'send_welcome_email task'."),
  action: text(600).describe("What `to` does, naming the real function, class or component."),
  code: z.array(codeRef).max(10).optional().describe("path[:line[-end]] references the agent actually read."),
  confidence: z.enum(CONFIDENCE).describe("verified = code read (needs code); likely = inferred (no code)."),
  condition: z.string().trim().max(160).optional().describe("e.g. 'only when mode=payment'."),
  returns: z.string().trim().max(160).optional().describe("What comes back, e.g. '302 redirect to Stripe'."),
  plain: text(240).optional().describe("This step in one short sentence for a reader who does not code: 'The server checks that this admin may see users, then sends the list.'"),
});

export const traceSchema = z.object({
  id: idSchema,
  name: text(100),
  area: text(40).describe("Domain id (preferred) or area label."),
  entry: entryRefSchema.optional().describe("The inventory entry that starts this trace."),
  covers: z.array(entryRefSchema).max(100).default([]).describe("Inventory entries this trace covers."),
  steps: z.array(traceStepSchema).min(2).max(LIMITS.traceSteps),
});

// --- processes -----------------------------------------------------------------

export const branchSchema = z.object({ when: text(80), to: idSchema });

export const processNodeSchema = z.object({
  id: idSchema,
  type: z.enum(NODE_TYPES),
  label: text(120).describe("Plain business language. No class, function or file names."),
  actor: idSchema.optional().describe(`Lane: an actor id, or '${SYSTEM_LANE}'.`),
  next: z
    .union([z.array(idSchema).max(10), z.array(branchSchema).max(10)])
    .optional()
    .describe("start/step/wait: ['node-id']. decision: [{ when, to }, ...]. Not on end/failure."),
  implementedBy: z
    .array(z.object({ trace: idSchema, steps: z.array(z.number().int().min(1)).max(60).optional() }))
    .max(10)
    .optional()
    .describe("Technical steps (1-based) that carry this node out."),
  sla: z.string().trim().max(80).optional(),
  detail: text(240).optional().describe("What happens here, in one or two short plain sentences: 'Only people in the admin's own company are shown.'"),
  why: text(200).optional().describe("Why it is done, in plain words, if the code or docs say so: 'Stops one company seeing another's staff.'"),
});

export const processSchema = z.object({
  id: idSchema,
  name: text(100).describe("Business wording: 'Learner subscribes to a plan'."),
  area: text(40),
  actor: idSchema.describe("Actor who starts it."),
  trigger: z.object({ kind: z.enum(TRIGGER_KINDS), description: text(200) }),
  outcome: text(300).describe("The business end state."),
  summary: z.string().trim().max(400).optional(),
  nodes: z.array(processNodeSchema).min(2).max(LIMITS.processNodes),
  traces: z.array(idSchema).max(20).optional(),
  rules: z.array(text(240)).max(20).optional(),
  importance: z.number().int().min(1).max(3).optional().describe("1 = core to the business (sign up, pay, use the product), 2 = normal, 3 = upkeep."),
});

// --- the whole map ---------------------------------------------------------------

export const mapShape = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  project: z.object({
    name: text(80),
    description: z.string().trim().max(400).optional(),
    repoUrl: z.string().trim().url().max(300).optional(),
    plain: text(400).optional().describe("What the app is, for someone who has never seen it: who uses it and what for. No technology."),
    glossary: z.array(z.object({ word: text(40), meaning: text(200) })).max(60).optional().describe("The project's own words, explained."),
    ignore: z.array(text(200)).max(100).optional().describe("Files that never matter for 'what does this change affect?', as patterns: 'scripts/**', '*.sql'. Documents, styles, pictures, lock files and generated files are left out by default."),
  }),
  actors: z.array(actorSchema).max(LIMITS.actors).default([]),
  containers: z.array(containerSchema).max(LIMITS.containers).default([]),
  domains: z.array(domainSchema).max(LIMITS.domains).default([]),
  modules: z.array(moduleSchema).max(LIMITS.modules).default([]),
  edges: z.array(edgeSchema).max(LIMITS.edges).default([]),
  processes: z.array(processSchema).max(LIMITS.processes).default([]),
  traces: z.array(traceSchema).max(LIMITS.traces).default([]),
  inventory: z.array(inventoryEntrySchema).max(LIMITS.inventory).default([]),
  checked: z
    .object({
      at: z.string().max(40),
      commits: z.record(z.string().max(300), z.string().regex(/^[0-9a-f]{7,64}$/)),
      traces: z.record(idSchema, z.string().max(40)).optional(),
      prints: z.record(idSchema, z.string().regex(/^(?:[0-9a-f-]{16})*$/).max(16 * 10 * LIMITS.traceSteps)).optional().describe("Per code path: a fingerprint of the code behind each of its links, from when it was last checked."),
    })
    .optional()
    .describe("Written by the tools: the commit(s) the map was last checked against, and code paths re-checked since."),
  generatedAt: z.string().max(40).optional(),
  generator: z.string().max(80).optional(),
});

export type FlowMap = z.output<typeof mapShape>;
export type MapInput = z.input<typeof mapShape>;
export type Actor = z.output<typeof actorSchema>;
export type Container = z.output<typeof containerSchema>;
export type Domain = z.output<typeof domainSchema>;
export type MapModule = z.output<typeof moduleSchema>;
export type Edge = z.output<typeof edgeSchema>;
export type Trace = z.output<typeof traceSchema>;
export type TraceStep = z.output<typeof traceStepSchema>;
export type Process = z.output<typeof processSchema>;
export type ProcessNode = z.output<typeof processNodeSchema>;
export type InventoryEntry = z.output<typeof inventoryEntrySchema>;
export type EntryRef = z.output<typeof entryRefSchema>;

export type ValidationResult = { ok: true; map: FlowMap } | { ok: false; errors: string[] };

// --- helpers ---------------------------------------------------------------------

export function formatPath(path: ReadonlyArray<PropertyKey>): string {
  return path.reduce<string>((acc, key) => {
    if (typeof key === "number") return `${acc}[${key}]`;
    return acc ? `${acc}.${String(key)}` : String(key);
  }, "");
}

function editDistance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0]!;
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = prev[j]!;
      prev[j] = Math.min(prev[j]! + 1, prev[j - 1]! + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return prev[b.length]!;
}

/** "Did you mean" list: the closest existing ids by name, then by edit distance. */
export function closest(id: string, candidates: Iterable<string>, max = 3): string[] {
  const scored = [...new Set(candidates)].map((c) => {
    const contains = c.includes(id) || id.includes(c) ? -0.5 : 0;
    return { c, score: contains + editDistance(id, c) };
  });
  return scored
    .filter((s) => s.score <= Math.max(3, Math.ceil(id.length / 2)))
    .sort((a, b) => a.score - b.score || a.c.localeCompare(b.c))
    .slice(0, max)
    .map((s) => s.c);
}

function unknown(where: string, what: string, id: string, candidates: Iterable<string>): string {
  const near = closest(id, candidates);
  const hint = near.length > 0 ? `; did you mean ${near.map((n) => `'${n}'`).join(" or ")}?` : "";
  return `${where}: no ${what} with id '${id}'${hint}`;
}

/**
 * Process labels are for business readers. These patterns are code, not
 * prose: `Foo.bar`, `do_thing()`, `send_email`, `apps/billing/x.py`.
 * Plain CamelCase words (PayPal, YouTube) are allowed here; `lintMap` warns
 * about them instead.
 */
const CODE_IN_LABEL: Array<[RegExp, string]> = [
  [/\b[A-Za-z_]\w*\.[A-Za-z_]\w*\s*\(/, "a method call"],
  [/\b[A-Za-z_]\w*\(\)/, "a function call"],
  [/\b[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]+)+\.[a-z_]\w*/, "a Class.method reference"],
  [/\b[a-z][a-z0-9]*_[a-z0-9_]+\b/, "a snake_case identifier"],
  [/\b[\w-]+\/[\w./-]+\.(?:py|ts|tsx|js|jsx|rb|go|java|kt|php|cs)\b/, "a file path"],
];

export function codeInLabel(label: string): string | null {
  for (const [re, what] of CODE_IN_LABEL) {
    const m = label.match(re);
    if (m) return `${what} ('${m[0]}')`;
  }
  return null;
}

/**
 * Cross-reference rules. Assumes the shape already parsed. Each message names
 * the field and says how to fix it.
 */
export function crossReferenceErrors(map: FlowMap): string[] {
  const errors: string[] = [];

  // One namespace for every box a step or edge can point at.
  const owner = new Map<string, string>();
  const claim = (collection: string, i: number, id: string) => {
    const prev = owner.get(id);
    if (prev) errors.push(`${collection}[${i}].id: '${id}' is already used by ${prev}; ids must be unique across actors, containers, domains and modules`);
    else owner.set(id, `${collection}[${i}]`);
  };
  map.actors.forEach((a, i) => claim("actors", i, a.id));
  map.containers.forEach((c, i) => claim("containers", i, c.id));
  map.domains.forEach((d, i) => claim("domains", i, d.id));
  map.modules.forEach((m, i) => claim("modules", i, m.id));

  const actorIds = new Set(map.actors.map((a) => a.id));
  const containerIds = new Set(map.containers.map((c) => c.id));
  const domainIds = new Set(map.domains.map((d) => d.id));
  const moduleIds = new Set(map.modules.map((m) => m.id));
  const boxIds = new Set([...actorIds, ...containerIds, ...moduleIds]);
  const anyIds = new Set([...boxIds, ...domainIds]);

  map.domains.forEach((d, i) => {
    d.containers.forEach((c, j) => {
      if (!containerIds.has(c)) errors.push(unknown(`domains[${i}].containers[${j}]`, "container", c, containerIds));
    });
  });

  map.modules.forEach((m, i) => {
    if (!domainIds.has(m.domain)) {
      // Suggest the domain whose other modules share the longest path prefix.
      const near = closest(m.domain, domainIds);
      const byPath = suggestDomainByPath(map, m);
      const hints = [...new Set([...byPath, ...near])].slice(0, 3);
      errors.push(
        `modules[${i}].domain: module '${m.id}' has unknown domain '${m.domain}'${hints.length ? `; nearest: ${hints.map((h) => `'${h}'`).join(", ")}` : "; add it with save_architecture"}`,
      );
    }
    if (!containerIds.has(m.container)) errors.push(unknown(`modules[${i}].container`, "container", m.container, containerIds));
  });

  map.edges.forEach((e, i) => {
    if (!anyIds.has(e.from)) errors.push(unknown(`edges[${i}].from`, "actor, container, domain or module", e.from, anyIds));
    if (!anyIds.has(e.to)) errors.push(unknown(`edges[${i}].to`, "actor, container, domain or module", e.to, anyIds));
  });

  // Inventory.
  const entries = new Map<string, number>();
  map.inventory.forEach((e, i) => {
    const key = entryKey(e);
    if (entries.has(key)) errors.push(`inventory[${i}]: duplicate entry ${e.kind} '${e.name}' (same as inventory[${entries.get(key)}])`);
    else entries.set(key, i);
    if (e.container && !containerIds.has(e.container)) errors.push(unknown(`inventory[${i}].container`, "container", e.container, containerIds));
    if (e.module && !moduleIds.has(e.module)) errors.push(unknown(`inventory[${i}].module`, "module", e.module, moduleIds));
  });

  // Traces.
  const traceIds = new Map<string, number>();
  map.traces.forEach((t, i) => {
    if (traceIds.has(t.id)) errors.push(`traces[${i}].id: duplicate trace id '${t.id}'`);
    else traceIds.set(t.id, t.steps.length);
    if (t.entry && !entries.has(entryKey(t.entry))) {
      errors.push(`traces[${i}].entry: ${t.entry.kind} '${t.entry.name}' is not in the inventory; add it with save_inventory first`);
    }
    t.covers.forEach((c, j) => {
      if (!entries.has(entryKey(c))) errors.push(`traces[${i}].covers[${j}]: ${c.kind} '${c.name}' is not in the inventory; add it with save_inventory first`);
    });
    t.steps.forEach((s, j) => {
      const at = `traces[${i}].steps[${j}]`;
      if (!boxIds.has(s.from)) errors.push(unknown(`${at}.from`, "actor, container or module", s.from, boxIds));
      if (!boxIds.has(s.to)) errors.push(unknown(`${at}.to`, "actor, container or module", s.to, boxIds));
      const codes = s.code ?? [];
      if (s.confidence === "likely" && codes.length > 0) {
        errors.push(`${at}: confidence 'likely' must have no code; cite code only for lines you read and mark the step 'verified'`);
      }
      if (s.confidence === "verified" && codes.length === 0) {
        errors.push(`${at}: confidence 'verified' needs at least one code reference; if you did not read the code, use 'likely'`);
      }
    });
  });

  // Processes.
  const processIds = new Set<string>();
  map.processes.forEach((p, i) => {
    const at = `processes[${i}]`;
    if (processIds.has(p.id)) errors.push(`${at}.id: duplicate process id '${p.id}'`);
    processIds.add(p.id);
    if (!actorIds.has(p.actor)) errors.push(unknown(`${at}.actor`, "actor", p.actor, actorIds));
    (p.traces ?? []).forEach((t, j) => {
      if (!traceIds.has(t)) errors.push(unknown(`${at}.traces[${j}]`, "trace", t, traceIds.keys()));
    });
    errors.push(...processGraphErrors(p, at, actorIds, traceIds));
  });

  for (const [where, value] of plainTexts(map)) {
    const code = codeInPlain(value);
    if (code) errors.push(`${where}: '${value}' contains ${code}; this text is for readers who do not code, so say what happens in everyday words`);
  }
  return errors;
}

/** Every text written for readers who do not code, with its place. */
export function* plainTexts(map: FlowMap): Generator<[where: string, text: string, kind: "name" | "text"]> {
  if (map.project.plain) yield ["project.plain", map.project.plain, "text"];
  for (const [i, g] of (map.project.glossary ?? []).entries()) yield [`project.glossary[${i}].meaning`, g.meaning, "text"];
  for (const key of ["actors", "containers"] as const)
    for (const [i, x] of map[key].entries()) {
      if (x.plainName) yield [`${key}[${i}].plainName`, x.plainName, "name"];
      if (x.plain) yield [`${key}[${i}].plain`, x.plain, "text"];
    }
  for (const [i, d] of map.domains.entries()) if (d.plain) yield [`domains[${i}].plain`, d.plain, "text"];
  for (const [i, e] of map.inventory.entries()) if (e.plain) yield [`inventory[${i}].plain`, e.plain, "text"];
  for (const [i, t] of map.traces.entries()) for (const [j, s] of t.steps.entries()) if (s.plain) yield [`traces[${i}].steps[${j}].plain`, s.plain, "text"];
  for (const [i, p] of map.processes.entries())
    for (const [j, n] of p.nodes.entries()) {
      if (n.detail) yield [`processes[${i}].nodes[${j}].detail`, n.detail, "text"];
      if (n.why) yield [`processes[${i}].nodes[${j}].why`, n.why, "text"];
    }
}

function suggestDomainByPath(map: FlowMap, m: { id: string; paths?: string[] }): string[] {
  const mine = (m.paths ?? []).map((p) => p.split(/[\\/]/).slice(0, -1).join("/")).filter(Boolean);
  if (mine.length === 0) return [];
  const scores = new Map<string, number>();
  for (const other of map.modules) {
    if (other.id === m.id) continue;
    for (const a of mine) {
      for (const b of other.paths ?? []) {
        if (b.startsWith(a)) scores.set(other.domain, (scores.get(other.domain) ?? 0) + 1);
      }
    }
  }
  const domainIds = new Set(map.domains.map((d) => d.id));
  return [...scores].filter(([d]) => domainIds.has(d)).sort((a, b) => b[1] - a[1]).map(([d]) => d);
}

function processGraphErrors(
  p: Process,
  at: string,
  actorIds: Set<string>,
  traceSteps: Map<string, number>,
): string[] {
  const errors: string[] = [];
  const nodes = new Map<string, ProcessNode>();
  p.nodes.forEach((n, j) => {
    if (nodes.has(n.id)) errors.push(`${at}.nodes[${j}].id: duplicate node id '${n.id}' in process '${p.id}'`);
    nodes.set(n.id, n);
  });

  const starts = p.nodes.filter((n) => n.type === "start");
  if (starts.length !== 1) errors.push(`${at}: needs exactly one 'start' node, found ${starts.length}`);
  if (!p.nodes.some((n) => n.type === "end")) errors.push(`${at}: needs at least one 'end' node (the business outcome)`);

  const targets = (n: ProcessNode): string[] =>
    (n.next ?? []).map((x) => (typeof x === "string" ? x : x.to));

  p.nodes.forEach((n, j) => {
    const nat = `${at}.nodes[${j}]`;
    const next = n.next ?? [];
    const isBranches = next.length > 0 && typeof next[0] !== "string";
    if (n.type === "end" || n.type === "failure") {
      if (next.length > 0) errors.push(`${nat}.next: a '${n.type}' node ends the process; remove 'next'`);
    } else if (n.type === "decision") {
      if (!isBranches || next.length < 2) {
        errors.push(`${nat}.next: a decision needs 2 or more labelled branches, e.g. [{ "when": "Payment succeeds", "to": "n5" }, { "when": "Payment fails", "to": "n9" }]`);
      }
    } else {
      if (next.length === 0) errors.push(`${nat}.next: a '${n.type}' node needs 'next' (the node that follows)`);
      if (isBranches) errors.push(`${nat}.next: only decisions have labelled branches; use ["node-id"]`);
    }
    for (const to of targets(n)) {
      if (!nodes.has(to)) errors.push(unknown(`${nat}.next`, "node", to, nodes.keys()));
    }
    if (n.actor && n.actor !== SYSTEM_LANE && !actorIds.has(n.actor)) {
      errors.push(unknown(`${nat}.actor`, `actor (or '${SYSTEM_LANE}')`, n.actor, [...actorIds, SYSTEM_LANE]));
    }
    const code = codeInLabel(n.label);
    if (code) errors.push(`${nat}.label: '${n.label}' contains ${code}; process labels are for business readers, so describe what happens in plain words and put code names in the trace`);
    (n.implementedBy ?? []).forEach((ref, k) => {
      const count = traceSteps.get(ref.trace);
      if (count === undefined) {
        errors.push(unknown(`${nat}.implementedBy[${k}].trace`, "trace", ref.trace, traceSteps.keys()));
        return;
      }
      for (const s of ref.steps ?? []) {
        if (s > count) errors.push(`${nat}.implementedBy[${k}].steps: trace '${ref.trace}' has ${count} steps, so step ${s} does not exist (steps are 1-based)`);
      }
    });
  });

  // Every node must be reachable from the start.
  if (starts.length === 1) {
    const seen = new Set<string>([starts[0]!.id]);
    const queue = [starts[0]!.id];
    while (queue.length > 0) {
      const n = nodes.get(queue.shift()!);
      if (!n) continue;
      for (const to of targets(n)) {
        if (!seen.has(to) && nodes.has(to)) {
          seen.add(to);
          queue.push(to);
        }
      }
    }
    const orphans = p.nodes.filter((n) => !seen.has(n.id)).map((n) => n.id);
    if (orphans.length > 0) errors.push(`${at}: node(s) ${orphans.map((o) => `'${o}'`).join(", ")} cannot be reached from the start; link them with 'next' or remove them`);
  }
  return errors;
}

export function validateMap(input: unknown): ValidationResult {
  const parsed = mapShape.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map((issue) => {
        const where = formatPath(issue.path);
        return where ? `${where}: ${issue.message}` : issue.message;
      }),
    };
  }
  const errors = crossReferenceErrors(parsed.data);
  return errors.length > 0 ? { ok: false, errors } : { ok: true, map: parsed.data };
}

/** True for a container that sits outside the system boundary. */
export const isExternal = (c: { kind: string; external?: boolean }) => c.kind === "external" || c.external === true;

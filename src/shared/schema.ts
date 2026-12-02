import { z } from "zod";
import { LAYERS } from "./model.js";

/**
 * The map file (`.flow-diag/map.json`) is the contract between the agent that
 * writes it and the viewer that draws it. Keep this schema the single source
 * of truth: the MCP tools, the CLI validator and the viewer all use it.
 */

export const SCHEMA_VERSION = 1 as const;

export { LAYERS, LAYER_LABELS, connections, type Layer } from "./model.js";

const idSchema = z
  .string()
  .regex(
    /^[a-z0-9][a-z0-9_-]{0,63}$/,
    "use 1-64 lowercase letters, digits, '-' or '_', starting with a letter or digit",
  );

const codeRef = z.string().trim().min(1).max(300);

export const moduleSchema = z.object({
  id: idSchema.describe("Stable id, e.g. 'subscriptions'. Steps refer to modules by this id."),
  name: z.string().trim().min(1).max(60).describe("The name developers use for it, e.g. 'Subscriptions'."),
  layer: z
    .enum(LAYERS)
    .describe(
      "frontend = a UI app; core = shared infrastructure (API layer, auth, queues, database, realtime); feature = a business module; external = a third-party service.",
    ),
  tech: z.string().trim().max(60).optional().describe("Short tech label, e.g. 'Django app', 'Next.js', 'Celery'."),
  summary: z.string().trim().min(1).max(600).describe("One or two sentences on what this module is responsible for."),
  paths: z
    .array(codeRef)
    .max(20)
    .optional()
    .describe("Where its code lives, relative to the project root, e.g. 'apps/subscriptions'."),
});

export const stepSchema = z.object({
  module: idSchema.describe("Id of the module this step happens in."),
  action: z
    .string()
    .trim()
    .min(1)
    .max(600)
    .describe("What happens here, in one or two sentences, naming the real function, class or component."),
  payload: z
    .string()
    .trim()
    .max(120)
    .optional()
    .describe("What is passed on to the next step, e.g. 'POST /api/v1/billing/checkout/' or 'Subscription row'."),
  code: z
    .array(codeRef)
    .max(10)
    .optional()
    .describe("Code references for this step, relative to the project root, e.g. 'apps/billing/views.py:88'."),
});

export const flowSchema = z.object({
  id: idSchema.describe("Stable id, e.g. 'subscribe-to-plan'."),
  name: z.string().trim().min(1).max(80).describe("A user-facing journey, e.g. 'Learner subscribes to a plan'."),
  area: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .optional()
    .describe("Feature area this journey belongs to, e.g. 'Billing' or 'Courses'. The viewer groups journeys by area."),
  summary: z.string().trim().max(400).optional(),
  steps: z.array(stepSchema).min(2).max(60),
});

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

export const inventoryEntrySchema = z.object({
  kind: z
    .enum(INVENTORY_KINDS)
    .describe(
      "page = a UI route/screen; endpoint = an API route; task = a background job; schedule = a periodic job; webhook = an inbound callback from a third party; consumer = a websocket/queue consumer; command = a CLI/management command; signal = an event handler; other = anything else a journey can start from.",
    ),
  name: z
    .string()
    .trim()
    .min(1)
    .max(160)
    .describe("How developers refer to it, e.g. 'POST /api/v1/billing/checkout/', '/courses/[slug]', 'send_invoice_email'."),
  area: z.string().trim().min(1).max(40).optional().describe("Feature area, matching the journeys' area."),
  code: codeRef.optional().describe("Where it is defined, e.g. 'apps/billing/urls.py:14'."),
  flows: z.array(idSchema).max(50).optional().describe("Ids of the journeys that cover it. Empty = not covered yet."),
});

/** Inventory entries are identified by kind + name. */
export const inventoryKey = (e: { kind: string; name: string }) => `${e.kind} ${e.name.trim().toLowerCase()}`;

/** Shape only. Use `validateMap` for the cross-reference checks. */
export const mapShape = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  project: z.object({
    name: z.string().trim().min(1).max(80),
    description: z.string().trim().max(400).optional(),
  }),
  modules: z.array(moduleSchema).min(1).max(200),
  flows: z.array(flowSchema).max(300).default([]),
  inventory: z
    .array(inventoryEntrySchema)
    .max(2000)
    .optional()
    .describe("Everything in the code a journey can start from. Used to measure and resume coverage."),
  generatedAt: z.string().max(40).optional(),
  generator: z.string().max(80).optional(),
});

export type FlowMap = z.output<typeof mapShape>;
export type MapModule = z.output<typeof moduleSchema>;
export type MapFlow = z.output<typeof flowSchema>;
export type MapStep = z.output<typeof stepSchema>;
export type InventoryEntry = z.output<typeof inventoryEntrySchema>;

export type ValidationResult =
  | { ok: true; map: FlowMap }
  | { ok: false; errors: string[] };

function formatPath(path: ReadonlyArray<PropertyKey>): string {
  return path.reduce<string>((acc, key) => {
    if (typeof key === "number") return `${acc}[${key}]`;
    return acc ? `${acc}.${String(key)}` : String(key);
  }, "");
}

/** Checks that ids are unique and every step points at a module that exists. */
export function crossReferenceErrors(map: FlowMap): string[] {
  const errors: string[] = [];
  const moduleIds = new Set<string>();
  map.modules.forEach((m, i) => {
    if (moduleIds.has(m.id)) errors.push(`modules[${i}].id: duplicate module id '${m.id}'`);
    moduleIds.add(m.id);
  });
  const flowIds = new Set<string>();
  map.flows.forEach((f, i) => {
    if (flowIds.has(f.id)) errors.push(`flows[${i}].id: duplicate flow id '${f.id}'`);
    flowIds.add(f.id);
    f.steps.forEach((s, j) => {
      if (!moduleIds.has(s.module)) {
        errors.push(`flows[${i}].steps[${j}].module: no module with id '${s.module}' (flow '${f.id}')`);
      }
    });
  });
  const entryKeys = new Set<string>();
  (map.inventory ?? []).forEach((e, i) => {
    const key = inventoryKey(e);
    if (entryKeys.has(key)) errors.push(`inventory[${i}]: duplicate entry ${e.kind} '${e.name}'`);
    entryKeys.add(key);
    (e.flows ?? []).forEach((id, j) => {
      if (!flowIds.has(id)) errors.push(`inventory[${i}].flows[${j}]: no flow with id '${id}'`);
    });
  });
  return errors;
}

export interface Coverage {
  total: number;
  covered: number;
  areas: Array<{ area: string; total: number; covered: number }>;
  uncovered: InventoryEntry[];
}

/** How much of the inventory is covered by at least one journey. */
export function coverage(map: Pick<FlowMap, "inventory">): Coverage {
  const entries = map.inventory ?? [];
  const byArea = new Map<string, { total: number; covered: number }>();
  const uncovered: InventoryEntry[] = [];
  for (const e of entries) {
    const area = e.area ?? "Other";
    const row = byArea.get(area) ?? { total: 0, covered: 0 };
    row.total += 1;
    if ((e.flows ?? []).length > 0) row.covered += 1;
    else uncovered.push(e);
    byArea.set(area, row);
  }
  return {
    total: entries.length,
    covered: entries.length - uncovered.length,
    areas: [...byArea].map(([area, row]) => ({ area, ...row })).sort((a, b) => a.area.localeCompare(b.area)),
    uncovered,
  };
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

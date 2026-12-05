/**
 * Dependency-free pieces of the map model, safe to import from the browser
 * bundle (the zod schema lives in schema.ts and stays on the server).
 */

/** Where a module sits on the map, left to right. */
export const LAYERS = ["frontend", "core", "feature", "external"] as const;
export type Layer = (typeof LAYERS)[number];

export const LAYER_LABELS: Record<Layer, string> = {
  frontend: "Frontend apps",
  core: "Core infrastructure",
  feature: "Feature modules",
  external: "External services",
};

/** Distinct module pairs that are joined by at least one step, in first-seen order. */
export function connections(flows: ReadonlyArray<{ steps: ReadonlyArray<{ module: string }> }>): Array<[string, string]> {
  const seen = new Set<string>();
  const out: Array<[string, string]> = [];
  for (const flow of flows) {
    for (let i = 1; i < flow.steps.length; i++) {
      const a = flow.steps[i - 1]!.module;
      const b = flow.steps[i]!.module;
      if (a === b) continue;
      const key = a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push([a, b]);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Map format v2: three linked views (architecture, business process,
// technical trace). Kept dependency-free so the viewer can import it.
// ---------------------------------------------------------------------------

export const ACTOR_KINDS = ["person", "system", "external"] as const;
export type ActorKind = (typeof ACTOR_KINDS)[number];

/** Things that are deployed or run (architecture level 1). */
export const CONTAINER_KINDS = [
  "frontend",
  "service",
  "worker",
  "scheduler",
  "realtime",
  "database",
  "cache",
  "queue",
  "storage",
  "external",
] as const;
export type ContainerKind = (typeof CONTAINER_KINDS)[number];

export const MODULE_KINDS = ["app", "package", "service", "library"] as const;
export const COMPONENT_KINDS = ["view", "service", "model", "task", "consumer", "component", "hook"] as const;

/** How one box talks to another. Used by edges and trace steps. */
export const EDGE_KINDS = [
  "http",
  "ws",
  "queue",
  "event",
  "webhook",
  "db",
  "cache",
  "storage",
  "call",
  "email",
  "sms",
  "push",
  "return",
] as const;
export type EdgeKind = (typeof EDGE_KINDS)[number];

export const EDGE_KIND_LABELS: Record<EdgeKind, string> = {
  http: "HTTP request",
  ws: "Websocket",
  queue: "Queued job or message",
  event: "Event or signal",
  webhook: "Webhook from a third party",
  db: "Database read/write",
  cache: "Cache read/write",
  storage: "Object storage",
  call: "In-process call",
  email: "Email",
  sms: "SMS",
  push: "Push notification",
  return: "Response",
};

export const TRIGGER_KINDS = ["user-action", "schedule", "webhook", "event", "command"] as const;
export const NODE_TYPES = ["start", "step", "decision", "wait", "end", "failure"] as const;
export type NodeType = (typeof NODE_TYPES)[number];

export const CONFIDENCE = ["verified", "likely"] as const;

/** The lane for steps no specific actor performs. */
export const SYSTEM_LANE = "system";

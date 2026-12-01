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

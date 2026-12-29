/**
 * Inventory table rows: every entry point with the traces that cover it and a
 * status (covered, uncovered, ignored, stale), plus coverage per area. Pure.
 */
import type { FlowMap } from "./schema.js";

export type EntryStatus = "covered" | "uncovered" | "ignored" | "stale";

export interface InventoryRow {
  key: string;
  kind: string;
  name: string;
  area: string;
  container?: string;
  module?: string;
  code?: string;
  /** The plain sentence, when one is written. */
  plain?: string;
  /** Runs inside the app or is started by staff: nobody using the app sees it. */
  upkeep: boolean;
  traces: string[];
  status: EntryStatus;
  /** Why it is ignored, or what is wrong with its code reference. */
  note?: string;
}

export interface AreaCoverage {
  area: string;
  name: string;
  total: number;
  covered: number;
}

const keyOf = (e: { kind: string; name: string }) => `${e.kind} ${e.name.trim().toLowerCase()}`;

/**
 * @param staleRefs code references reported stale (`checkRefs`), as "ref" strings;
 *        an entry whose own code reference is stale gets status "stale".
 */
export function inventoryRows(map: FlowMap, staleRefs: ReadonlyMap<string, string> = new Map()): InventoryRow[] {
  const tracesBy = new Map<string, string[]>();
  for (const t of map.traces) {
    const keys = new Set([...(t.entry ? [keyOf(t.entry)] : []), ...t.covers.map(keyOf)]);
    for (const k of keys) tracesBy.set(k, [...(tracesBy.get(k) ?? []), t.id]);
  }
  return map.inventory.map((e) => {
    const key = keyOf(e);
    const traces = tracesBy.get(key) ?? [];
    const stale = e.code ? staleRefs.get(e.code) : undefined;
    const status: EntryStatus = stale ? "stale" : e.ignored ? "ignored" : traces.length ? "covered" : "uncovered";
    return {
      key,
      kind: e.kind,
      name: e.name,
      area: e.area ?? "Other",
      ...(e.container ? { container: e.container } : {}),
      ...(e.module ? { module: e.module } : {}),
      ...(e.code ? { code: e.code } : {}),
      ...(e.plain ? { plain: e.plain } : {}),
      upkeep: e.kind === "command" || e.kind === "signal" || !!e.ignored,
      traces,
      status,
      ...(stale ? { note: stale } : e.ignored ? { note: e.ignored.reason } : {}),
    };
  });
}

/** Coverage per area; ignored and stale-but-traced entries count as covered. */
export function areaCoverage(map: FlowMap, rows: InventoryRow[]): AreaCoverage[] {
  const names = new Map(map.domains.map((d) => [d.id, d.name]));
  const out = new Map<string, AreaCoverage>();
  for (const r of rows) {
    const a = out.get(r.area) ?? { area: r.area, name: names.get(r.area) ?? r.area, total: 0, covered: 0 };
    a.total += 1;
    if (r.status === "covered" || r.status === "ignored" || (r.status === "stale" && r.traces.length > 0)) a.covered += 1;
    out.set(r.area, a);
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

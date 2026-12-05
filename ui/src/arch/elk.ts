import ElkApi from "elkjs/lib/elk-api.js";
import type { ELK, ELKConstructorArguments } from "elkjs/lib/elk-api.js";
import workerUrl from "elkjs/lib/elk-worker.min.js?url";
import type { ArchGraph } from "../../../src/shared/arch";
import { hydrateLayout, layoutArchitecture, layoutGeometry, type ArchLayout, type LayoutGeometry } from "../../../src/shared/arch-layout";

// ELK runs in a Web Worker so a big map never blocks the page.
const ElkCtor = ElkApi as unknown as new (args?: ELKConstructorArguments) => ELK;
let elk: ELK | null = null;
const instance = () => (elk ??= new ElkCtor({ workerUrl }));

/**
 * Layouts by graph content, so going back to a level is instant. Only the
 * geometry is cached: nodes and edges (names, trace counts) always come from
 * the current graph. Geometry is also kept in localStorage, so reopening a
 * big map skips ELK entirely.
 */
const cache = new Map<string, Promise<LayoutGeometry>>();
const MAX = 40;
const STORE_PREFIX = "flow-diag:layout:v1:";
const STORE_MAX = 24;

/**
 * Everything ELK sees: node identity, nesting, text (box width) and tier, and
 * which connections exist. Edge labels and trace counts are not laid out by
 * ELK, so a save that only adds traces over existing connections keeps the
 * picture exactly where it was.
 */
export function graphKey(graph: ArchGraph): string {
  return JSON.stringify([
    graph.nodes.map((n) => [n.id, n.parent ?? "", n.name, n.sub ?? "", n.group ? 1 : 0, n.tier]),
    graph.edges.map((e) => e.id),
  ]);
}

/** FNV-1a, two seeds: a short storage key for a long graph key. */
function hash(s: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ s.length;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995);
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

function readStored(key: string): LayoutGeometry | null {
  try {
    const raw = localStorage.getItem(STORE_PREFIX + hash(key));
    if (!raw) return null;
    const saved = JSON.parse(raw) as { key: string; at: number; geo: LayoutGeometry };
    return saved.key === key ? saved.geo : null;
  } catch {
    return null;
  }
}

function store(key: string, geo: LayoutGeometry): void {
  try {
    const keys: Array<[string, number]> = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(STORE_PREFIX)) keys.push([k, Number(JSON.parse(localStorage.getItem(k) ?? "{}").at) || 0]);
    }
    keys.sort((x, y) => x[1] - y[1]);
    while (keys.length >= STORE_MAX) localStorage.removeItem(keys.shift()![0]);
    localStorage.setItem(STORE_PREFIX + hash(key), JSON.stringify({ key, at: Date.now(), geo }));
  } catch {
    /* storage full or off: the in-memory cache still works */
  }
}

export function layout(graph: ArchGraph): Promise<ArchLayout> {
  const key = graphKey(graph);
  let geo = cache.get(key);
  if (!geo) {
    const stored = readStored(key);
    geo = stored
      ? Promise.resolve(stored)
      : layoutArchitecture(instance(), graph).then((l) => {
          const g = layoutGeometry(l);
          store(key, g);
          return g;
        });
    geo = geo.catch((err: unknown) => {
      cache.delete(key);
      throw err;
    });
    cache.set(key, geo);
    if (cache.size > MAX) cache.delete(cache.keys().next().value!);
  }
  return geo.then((g) => {
    const l = hydrateLayout(g, graph);
    if (l) return l;
    // Cannot happen for a matching key, but never draw a wrong picture: lay out again.
    cache.delete(key);
    return layoutArchitecture(instance(), graph);
  });
}

/**
 * Start the worker and let ELK initialise while the map is still loading, so
 * the first layout does not pay for fetching and compiling the worker script.
 */
export function warmUp(): void {
  void instance()
    .layout({ id: "warm-up", children: [{ id: "a", width: 10, height: 10 }], edges: [] })
    .catch(() => {});
}

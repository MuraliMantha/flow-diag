import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { architectureGraph, areasGraph, breadcrumb, viewerGraph, edgeDetails, nodeDetails, resolveView, viewFor, type ArchLevel } from "../src/shared/arch.js";
import { layoutArchitecture, type ArchLayout } from "../src/shared/band-layout.js";
import type { FlowMap } from "../src/shared/schema.js";
import { bigMap } from "./big-map.js";
import { sampleMap } from "./fixtures.js";

const ids = (m: FlowMap, level: ArchLevel, focus?: string) => architectureGraph(m, level, focus).nodes.map((n) => n.id);
const edge = (m: FlowMap, level: ArchLevel, focus?: string) => Object.fromEntries(architectureGraph(m, level, focus).edges.map((e) => [e.id, e]));

describe("architecture levels", () => {
  const map = sampleMap();

  it("L0: actors, the system as one box, and external systems", () => {
    assert.deepEqual(ids(map, 0), ["a:customer", "a:stripe-events", "c:ses", "c:stripe", "sys"]);
    const e = edge(map, 0);
    assert.deepEqual(Object.keys(e).sort(), ["a:customer>sys:http", "a:stripe-events>sys:webhook", "sys>c:ses:email", "sys>c:stripe:http"]);
  });

  it("L1: every container, internal ones inside the system boundary, modules folded into their container", () => {
    const g = architectureGraph(map, 1);
    const parent = Object.fromEntries(g.nodes.map((n) => [n.id, n.parent ?? null]));
    assert.equal(parent["c:api"], "sys");
    assert.equal(parent["c:stripe"], null);
    assert.ok(!g.nodes.some((n) => n.type === "module" || n.type === "domain"));
    const e = edge(map, 1);
    // checkout + stripe-webhook both hop api -> postgres (via order-service / receipts).
    assert.deepEqual(e["c:api>c:postgres:db"]?.traces, ["checkout", "stripe-webhook"]);
    assert.equal(e["c:api>c:postgres:db"]?.label, "db · 2");
  });

  it("merges edges per pair and kind, and never draws returns", () => {
    const m = sampleMap();
    m.traces[0]!.steps.push({ from: "api", to: "web", kind: "return", async: false, label: "201", action: "Responds.", confidence: "likely" });
    const e = edge(m, 1);
    assert.ok(!Object.keys(e).some((k) => k.endsWith(":return")));
  });

  it("L2: domains inside their containers; double-click goes to the domain's modules", () => {
    const g = architectureGraph(map, 2);
    const orders = g.nodes.find((n) => n.id === "d:orders@api")!;
    assert.equal(orders.parent, "c:api");
    assert.deepEqual(orders.drill, { level: 3, focus: "orders" });
    assert.equal(g.nodes.find((n) => n.id === "c:api")!.group, true);
    assert.equal(g.nodes.find((n) => n.id === "c:postgres")!.group, false);
  });

  it("L2 focused on a container keeps only its domains and direct neighbours, collapsed", () => {
    const g = architectureGraph(map, 2, "api");
    assert.ok(g.nodes.every((n) => n.id === "c:api" || n.parent === "c:api" || n.collapsed || n.type === "actor"));
    assert.ok(g.edges.every((e) => e.from.endsWith("@api") || e.to.endsWith("@api") || e.from === "c:api" || e.to === "c:api"));
  });

  it("L3: the modules of one domain, other domains collapsed to one box each", () => {
    const g = architectureGraph(map, 3, "orders");
    assert.deepEqual(g.nodes.filter((n) => n.parent === "d:orders").map((n) => n.id), ["m:order-service", "m:payments", "m:receipts"]);
    assert.ok(g.nodes.some((n) => n.id === "c:postgres" && n.collapsed));
    assert.ok(!g.nodes.some((n) => n.id === "d:catalogue"), "an unconnected domain is not a neighbour");
  });

  it("does not join a group to a box drawn inside it", () => {
    for (const lv of [1, 2, 3] as ArchLevel[]) {
      const g = architectureGraph(map, lv, lv === 3 ? "orders" : undefined);
      const parent = new Map(g.nodes.map((n) => [n.id, n.parent]));
      const inside = (a: string, b: string) => {
        for (let p = parent.get(b); p; p = parent.get(p)) if (p === a) return true;
        return false;
      };
      assert.ok(g.edges.every((e) => !inside(e.from, e.to) && !inside(e.to, e.from)), `L${lv}`);
    }
  });

  it("normalises unknown levels and focuses, and maps item ids to views", () => {
    assert.deepEqual(resolveView(map, 9, undefined), { level: 1 });
    assert.deepEqual(resolveView(map, 3, "nope"), { level: 2 });
    assert.deepEqual(resolveView(map, 3, "receipts"), { level: 3, focus: "orders" });
    assert.deepEqual(resolveView(map, 2, "postgres"), { level: 2 });
    assert.deepEqual(viewFor(map, "payments"), { level: 3, focus: "orders", select: "m:payments" });
    assert.deepEqual(viewFor(map, "api"), { level: 1, select: "c:api" });
  });

  it("builds the breadcrumb", () => {
    assert.deepEqual(breadcrumb(map, 3, "orders").map((c) => c.label), ["Big picture", "What runs", "Business areas", "Orders & Payments"]);
    assert.deepEqual(breadcrumb(map, 2, "api").map((c) => c.label), ["Big picture", "What runs", "API server"]);
  });

  it("lists what touches a box: edges, traces, processes and entry points", () => {
    const g = architectureGraph(map, 1);
    const api = g.nodes.find((n) => n.id === "c:api")!;
    const d = nodeDetails(map, g, api);
    assert.deepEqual(d.processes.map((p) => p.id), ["pay-for-order"]);
    assert.deepEqual(d.traces.map((t) => t.id), ["checkout", "stripe-webhook"]);
    assert.ok(d.entries.some((e) => e.name === "POST /api/orders"));
    assert.ok(d.outbound.some((e) => e.to === "c:postgres"));
    const ed = edgeDetails(map, edge(map, 1)["c:api>c:postgres:db"]!);
    assert.deepEqual(ed.processes.map((p) => p.id), ["pay-for-order"]);
  });
});

/** Segments that pass through the inside of a box other than their own ends. */
function crossings(l: ArchLayout): string[] {
  const leaves = l.boxes.filter((b) => !b.node.group);
  const out: string[] = [];
  for (const r of l.routes) {
    for (let i = 1; i < r.points.length; i++) {
      const a = r.points[i - 1]!;
      const b = r.points[i]!;
      for (const box of leaves) {
        if (box.id === r.edge.from || box.id === r.edge.to) continue;
        const [x0, x1, y0, y1] = [Math.min(a.x, b.x), Math.max(a.x, b.x), Math.min(a.y, b.y), Math.max(a.y, b.y)];
        if (x1 > box.x + 1 && x0 < box.x + box.w - 1 && y1 > box.y + 1 && y0 < box.y + box.h - 1) out.push(`${r.id} through ${box.id}`);
      }
    }
  }
  return out;
}

describe("architecture layout", () => {
  const maps: Array<[string, FlowMap]> = [
    ["sample", sampleMap()],
    ["examples/shop", JSON.parse(readFileSync("examples/shop/.flow-diag/map.json", "utf8")) as FlowMap],
    ["big map", bigMap()],
  ];

  for (const [name, map] of maps) {
    for (const [lv, focus] of [[0], [1], [2], [2, map.modules[0]!.container], [3, map.domains[0]!.id]] as Array<[ArchLevel, string?]>) {
      for (const cols of [2, 5]) it(`${name}, ${cols} columns, L${lv}${focus ? ` (${focus})` : ""}: edges start and end on their boxes and never cut through another box`, async () => {
        const g = viewerGraph(map, lv, focus);
        const l = layoutArchitecture(g, cols);
        assert.equal(l.boxes.length, g.nodes.length);
        assert.equal(l.routes.length, g.edges.length);
        const box = new Map(l.boxes.map((b) => [b.id, b]));
        const on = (p: { x: number; y: number }, id: string) => {
          const b = box.get(id)!;
          return p.x >= b.x - 2 && p.x <= b.x + b.w + 2 && p.y >= b.y - 2 && p.y <= b.y + b.h + 2;
        };
        for (const r of l.routes) {
          assert.ok(on(r.points[0]!, r.edge.from), `${r.id} starts off ${r.edge.from}`);
          assert.ok(on(r.points.at(-1)!, r.edge.to), `${r.id} ends off ${r.edge.to}`);
        }
        assert.deepEqual(crossings(l), []);
        for (const b of l.boxes) {
          const p = b.node.parent ? box.get(b.node.parent) : undefined;
          if (p) assert.ok(b.x >= p.x && b.y >= p.y && b.x + b.w <= p.x + p.w && b.y + b.h <= p.y + p.h, `${b.id} outside ${p.id}`);
        }
      });
    }
  }

  it("keeps the rows: callers above apps above services above data", () => {
    const l = layoutArchitecture(architectureGraph(sampleMap(), 1));
    const y = Object.fromEntries(l.boxes.map((b) => [b.id, b.y]));
    assert.ok(y["a:customer"]! < y["c:web"]! && y["c:web"]! < y["c:api"]! && y["c:api"]! < y["c:postgres"]!);
    assert.deepEqual(l.bands.map((b) => b.label), ["People and callers", "Apps", "Services", "Background workers", "Data", "Outside services"]);
  });

  it("is deterministic", () => {
    const g = architectureGraph(sampleMap(), 2);
    assert.deepEqual(layoutArchitecture(g), layoutArchitecture(g));
  });

  it("business areas: every domain once, keeping its connections", () => {
    const map = sampleMap();
    const g = areasGraph(map);
    assert.deepEqual(g.nodes.filter((n) => n.type === "domain").map((n) => n.ref).sort(), map.domains.map((d) => d.id).sort());
    assert.ok(g.edges.some((e) => e.from === "d:orders" && e.to === "c:postgres" && e.traces.length === 2));
    const names = new Set(g.nodes.map((n) => n.id));
    assert.ok(g.edges.every((e) => names.has(e.from) && names.has(e.to)));
  });
});

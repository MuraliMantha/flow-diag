import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { layoutModules, type NodeBox } from "../src/shared/layout.js";
import type { Layer } from "../src/shared/model.js";
import { sampleMap } from "./fixtures.js";

function overlaps(a: NodeBox, b: NodeBox): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

function manyModules(counts: Partial<Record<Layer, number>>) {
  return Object.entries(counts).flatMap(([layer, n]) =>
    Array.from({ length: n }, (_, i) => ({ id: `${layer}-${i}`, layer: layer as Layer })),
  );
}

describe("layoutModules", () => {
  it("places every module exactly once, inside the canvas", () => {
    const { modules } = sampleMap();
    const layout = layoutModules(modules);
    assert.equal(Object.keys(layout.nodes).length, modules.length);
    for (const n of Object.values(layout.nodes)) {
      assert.ok(n.x >= 0 && n.y >= 0);
      assert.ok(n.x + n.w <= layout.width && n.y + n.h <= layout.height);
    }
  });

  it("orders layers left to right: frontend, core, feature, external", () => {
    const layout = layoutModules(sampleMap().modules);
    const x = (id: string) => layout.nodes[id]!.x;
    assert.ok(x("web") < x("api"));
    assert.ok(x("api") < x("orders"));
    assert.ok(x("orders") < x("stripe"));
  });

  it("never overlaps nodes, even for large maps", () => {
    const layout = layoutModules(manyModules({ frontend: 3, core: 9, feature: 47, external: 8 }));
    const nodes = Object.values(layout.nodes);
    assert.equal(nodes.length, 67);
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) assert.ok(!overlaps(nodes[i]!, nodes[j]!), `${nodes[i]!.id} overlaps ${nodes[j]!.id}`);
    }
  });

  it("wraps many feature modules into several columns", () => {
    const layout = layoutModules(manyModules({ feature: 20 }));
    const columns = new Set(Object.values(layout.nodes).map((n) => n.x));
    assert.ok(columns.size >= 3);
  });

  it("skips empty layers and is deterministic", () => {
    const modules = manyModules({ frontend: 1, external: 2 });
    const a = layoutModules(modules);
    const b = layoutModules(modules);
    assert.deepEqual(a, b);
    assert.deepEqual(a.bands.map((band) => band.layer), ["frontend", "external"]);
  });
});

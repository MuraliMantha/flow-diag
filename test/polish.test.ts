import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { architectureGraph } from "../src/shared/arch.js";
import { layoutArchitecture } from "../src/shared/band-layout.js";
import { agentFixPrompt, groupErrors, nameErrors } from "../src/shared/errors.js";
import { parseMap } from "../src/store.js";
import { clone, sampleMap } from "./fixtures.js";

describe("readable validation errors", () => {
  it("names the item an error is about", () => {
    const m = clone(sampleMap()) as unknown as Record<"containers" | "inventory", unknown[]>;
    (m.containers[1] as Record<string, unknown>).kind = "servce";
    (m.inventory[0] as Record<string, unknown>).kind = "route";
    const r = parseMap(m);
    assert.equal(r.ok, false);
    const errors = (r as { errors: string[] }).errors;
    assert.ok(errors.some((e) => e.startsWith("containers[1].kind (container 'api'): ")), errors.join("\n"));
    assert.ok(errors.some((e) => e.startsWith("inventory[0].kind (entry 'route POST /api/orders'): ")), errors.join("\n"));
  });

  it("leaves errors alone when the item has no name to show", () => {
    const json = { containers: [{ name: "No id" }] };
    assert.deepEqual(nameErrors(json, ["containers[0].id: required", "schemaVersion: bad"]), ["containers[0].id: required", "schemaVersion: bad"]);
    assert.deepEqual(nameErrors(null, ["x"]), ["x"]);
  });

  it("groups errors by item, in first-seen order, with map-wide errors in their own group", () => {
    const groups = groupErrors([
      "containers[0].kind (container 'api'): Invalid option",
      "schemaVersion: expected 2",
      "containers[0].summary (container 'api'): Required",
      "traces[3].steps[1].from: unknown actor 'x'",
    ]);
    assert.deepEqual(
      groups.map((g) => [g.key, g.title, g.items.length]),
      [
        ["containers[0]", "Container 'api'", 2],
        ["map", "The whole map", 1],
        ["traces[3]", "Trace 4", 1],
      ],
    );
    assert.deepEqual(groups[0]!.items[0], { path: "containers[0].kind", message: "Invalid option" });
    assert.deepEqual(groups[2]!.items[0], { path: "traces[3].steps[1].from", message: "unknown actor 'x'" });
  });

  it("writes a prompt the agent can act on", () => {
    const p = agentFixPrompt("/repo/.flow-diag/map.json", ["a: b", "c: d"]);
    assert.match(p, /^The flow-diag map at \/repo\/\.flow-diag\/map\.json fails validation \(2 errors\)\./);
    assert.match(p, /\n- a: b\n- c: d\n/);
    assert.match(p, /npx flow-diag validate "\/repo\/\.flow-diag\/map\.json"$/);
  });
});

describe("a stable picture", () => {
  it("a save that only adds a trace over existing connections moves nothing", () => {
    const map = sampleMap();
    const before = layoutArchitecture(architectureGraph(map, 1));
    const m2 = clone(map);
    m2.traces.push({ ...clone(m2.traces[0]!), id: "checkout-again", name: "Checkout again", covers: [] });
    delete (m2.traces.at(-1) as { entry?: unknown }).entry;
    const after = layoutArchitecture(architectureGraph(m2, 1));
    assert.deepEqual(after.boxes.map((b) => [b.id, b.x, b.y]), before.boxes.map((b) => [b.id, b.x, b.y]));
    assert.deepEqual(after.routes.map((r) => r.points), before.routes.map((r) => r.points));
  });
});

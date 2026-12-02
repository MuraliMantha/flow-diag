import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { connections, coverage, validateMap } from "../src/shared/schema.js";
import { sampleMap } from "./fixtures.js";

describe("validateMap", () => {
  it("accepts a well-formed map", () => {
    const result = validateMap(sampleMap());
    assert.equal(result.ok, true);
  });

  it("defaults flows to an empty list", () => {
    const { flows: _flows, ...rest } = sampleMap();
    const result = validateMap(rest);
    assert.ok(result.ok);
    assert.deepEqual(result.map.flows, []);
  });

  it("reports steps that point at unknown modules, with a precise path", () => {
    const map = sampleMap();
    map.flows[0]!.steps[2]!.module = "billing";
    const result = validateMap(map);
    assert.equal(result.ok, false);
    assert.ok(!result.ok && result.errors.some((e) => e.startsWith("flows[0].steps[2].module") && e.includes("'billing'")));
  });

  it("reports duplicate module and flow ids", () => {
    const map = sampleMap();
    map.modules.push({ ...map.modules[0]! });
    map.flows.push({ ...map.flows[0]! });
    const result = validateMap(map);
    assert.ok(!result.ok);
    assert.ok(result.errors.some((e) => e.includes("duplicate module id 'web'")));
    assert.ok(result.errors.some((e) => e.includes("duplicate flow id 'checkout'")));
  });

  it("rejects bad ids and unknown layers with field paths", () => {
    const map = sampleMap() as unknown as { modules: Array<Record<string, unknown>> };
    map.modules[0]!.id = "Web App";
    map.modules[1]!.layer = "middleware";
    const result = validateMap(map);
    assert.ok(!result.ok);
    assert.ok(result.errors.some((e) => e.startsWith("modules[0].id")));
    assert.ok(result.errors.some((e) => e.startsWith("modules[1].layer")));
  });

  it("rejects a flow with fewer than two steps", () => {
    const map = sampleMap();
    map.flows[0]!.steps = map.flows[0]!.steps.slice(0, 1);
    assert.equal(validateMap(map).ok, false);
  });

  it("rejects an unsupported schema version", () => {
    assert.equal(validateMap({ ...sampleMap(), schemaVersion: 2 }).ok, false);
  });
});

describe("connections", () => {
  it("returns each module pair once and skips self-steps", () => {
    const map = sampleMap();
    map.flows[0]!.steps.push({ module: "db", action: "Again." }, { module: "orders", action: "Back." });
    const pairs = connections(map.flows);
    const keys = pairs.map(([a, b]) => [a, b].sort().join("-"));
    assert.equal(new Set(keys).size, keys.length);
    assert.ok(!pairs.some(([a, b]) => a === b));
    assert.equal(pairs.length, 6);
  });
});

describe("inventory and coverage", () => {
  const withInventory = () => {
    const map = sampleMap();
    map.flows[0]!.area = "Checkout";
    map.inventory = [
      { kind: "endpoint", name: "POST /api/orders", area: "Checkout", code: "server/routes.ts:10", flows: ["checkout"] },
      { kind: "webhook", name: "POST /webhooks/stripe", area: "Checkout" },
      { kind: "task", name: "send_receipt", area: "Email" },
    ];
    return map;
  };

  it("accepts an inventory and journey areas", () => {
    assert.equal(validateMap(withInventory()).ok, true);
  });

  it("reports coverage per area and lists what is left", () => {
    const cov = coverage(withInventory());
    assert.equal(cov.total, 3);
    assert.equal(cov.covered, 1);
    assert.deepEqual(cov.areas, [
      { area: "Checkout", total: 2, covered: 1 },
      { area: "Email", total: 1, covered: 0 },
    ]);
    assert.deepEqual(cov.uncovered.map((e) => e.name), ["POST /webhooks/stripe", "send_receipt"]);
  });

  it("rejects duplicate entries and links to unknown journeys", () => {
    const map = withInventory();
    map.inventory!.push({ kind: "endpoint", name: "post /api/orders " });
    map.inventory![1]!.flows = ["ghost"];
    const result = validateMap(map);
    assert.equal(result.ok, false);
    const errors = result.ok ? [] : result.errors;
    assert.ok(errors.some((e) => /duplicate entry endpoint/.test(e)), errors.join("; "));
    assert.ok(errors.some((e) => /inventory\[1\]\.flows\[0\].*ghost/.test(e)), errors.join("; "));
  });

  it("allows up to 300 journeys", () => {
    const map = sampleMap();
    const base = map.flows[0]!;
    map.flows = Array.from({ length: 300 }, (_, i) => ({ ...base, id: `flow-${i}` }));
    assert.equal(validateMap(map).ok, true);
    map.flows.push({ ...base, id: "one-too-many" });
    assert.equal(validateMap(map).ok, false);
  });
});

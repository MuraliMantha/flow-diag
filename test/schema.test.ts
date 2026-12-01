import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { connections, validateMap } from "../src/shared/schema.js";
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

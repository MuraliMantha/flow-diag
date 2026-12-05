import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { classifyCore, migrateV1, migrationLosses } from "../src/shared/migrate.js";
import { validateMap } from "../src/shared/schema.js";
import { validateMap as validateV1 } from "../src/shared/schema-v1.js";
import { status } from "../src/status.js";
import { parseMap } from "../src/store.js";
import { clone, sampleMapV1 } from "./fixtures.js";

describe("migrating v1 maps", () => {
  it("produces a valid v2 map with nothing lost", () => {
    const v1 = sampleMapV1();
    const { map } = migrateV1(v1);
    const check = validateMap(map);
    assert.ok(check.ok, check.ok ? "" : check.errors.join("\n"));
    assert.deepEqual(migrationLosses(v1, map), []);
  });

  it("turns frontend, external and infrastructure modules into containers", () => {
    const { map } = migrateV1(sampleMapV1());
    const kinds = Object.fromEntries(map.containers.map((c) => [c.id, c.kind]));
    assert.deepEqual(kinds, { web: "frontend", api: "service", db: "database", stripe: "external" });
    assert.equal(map.containers.find((c) => c.id === "stripe")?.external, true);
  });

  it("puts feature modules in 'ungrouped' and other core code in 'platform', inside the service", () => {
    const { map } = migrateV1(sampleMapV1());
    const where = Object.fromEntries(map.modules.map((m) => [m.id, `${m.domain}@${m.container}`]));
    assert.deepEqual(where, { auth: "platform@api", orders: "ungrouped@api" });
  });

  it("converts each flow to a trace hop by hop, keeping actions, payloads and code", () => {
    const { map } = migrateV1(sampleMapV1());
    const t = map.traces[0]!;
    assert.equal(t.steps.length, 6);
    assert.deepEqual(t.steps.slice(0, 2).map((s) => [s.from, s.to]), [["user", "web"], ["web", "api"]]);
    assert.equal(t.steps[0]!.label, "POST /api/orders");
    assert.deepEqual(t.steps[3]!.code, ["server/orders/service.ts:42"]);
    assert.equal(t.steps[3]!.confidence, "verified");
    assert.equal(t.steps[4]!.confidence, "likely");
    assert.ok(t.steps.every((s) => s.kind === "call" && s.async === false));
    assert.deepEqual(t.entry, { kind: "endpoint", name: "POST /api/orders" });
  });

  it("moves coverage onto the traces", () => {
    const { map } = migrateV1(sampleMapV1());
    assert.deepEqual(map.traces[0]!.covers, [{ kind: "endpoint", name: "POST /api/orders" }]);
    assert.equal(status(map).coverage.covered, 1);
  });

  it("flags what needs agent work instead of guessing", () => {
    const { map, report } = migrateV1(sampleMapV1());
    const phases = Object.fromEntries(status(map).phases.map((p) => [p.phase, p]));
    assert.equal(phases.context!.done, false);
    assert.match(phases.domains!.detail, /Needs regrouping/);
    assert.equal(phases.processes!.done, false);
    assert.ok(report.todo.some((t) => /business processes/.test(t)));
  });

  it("keeps every module's name, summary, tech and paths", () => {
    const v1 = sampleMapV1();
    const { map } = migrateV1(v1);
    for (const m of v1.modules) {
      const box = [...map.containers, ...map.modules].find((b) => b.id === m.id)!;
      assert.deepEqual([box.name, box.summary, box.tech, box.paths], [m.name, m.summary, m.tech, m.paths], m.id);
    }
    const dropped = clone(map);
    const auth = dropped.modules.find((m) => m.id === "auth")!;
    assert.equal(auth.tech, "Express module");
    delete auth.tech;
    assert.deepEqual(migrationLosses(v1, dropped), ["module auth details"]);
  });

  it("asks for empty placeholder domains to be deleted", () => {
    const { map } = migrateV1(sampleMapV1());
    map.domains.push({ id: "sales", name: "Sales", summary: "Orders.", containers: ["api"] });
    for (const m of map.modules) m.domain = "sales";
    const domains = status(map).phases.find((p) => p.phase === "domains")!;
    assert.equal(domains.done, false);
    assert.match(domains.detail, /now empty: delete them .*'platform', 'ungrouped'/);
  });

  it("never reuses a v1 module id for a placeholder", () => {
    const v1 = sampleMapV1();
    v1.modules[2]!.id = "user";
    v1.modules.push({ id: "platform", name: "Platform code", layer: "core", summary: "Shared." });
    v1.flows[0]!.steps[2]!.module = "user";
    const { map } = migrateV1(v1);
    assert.ok(validateMap(map).ok);
    assert.ok(map.actors.some((a) => a.id === "user-2"));
    assert.ok(map.domains.some((d) => d.id === "platform-2"));
  });

  it("recognises infrastructure, but keeps framework apps as code", () => {
    assert.equal(classifyCore({ name: "Celery workers + Beat", tech: "Celery 5.4" }), "worker");
    assert.equal(classifyCore({ name: "Realtime (Channels)", tech: "Django Channels" }), "realtime");
    assert.equal(classifyCore({ name: "Redis", tech: "Redis 7" }), "cache");
    assert.equal(classifyCore({ name: "Access control (RBAC)", tech: "Django app" }), null);
    assert.equal(classifyCore({ name: "API core", tech: "Django 5.2 + DRF" }), "service");
  });

  it("is applied automatically when a v1 file is read", () => {
    const parsed = parseMap(JSON.parse(JSON.stringify(sampleMapV1())));
    assert.ok(parsed.ok && parsed.migrated && parsed.map.schemaVersion === 2);
  });

  it("reports an invalid v1 file with its v1 errors", () => {
    const bad = sampleMapV1();
    bad.flows[0]!.steps[0]!.module = "ghost";
    const parsed = parseMap(bad);
    assert.ok(!parsed.ok && parsed.errors.some((e) => e.startsWith("(format v1)") && e.includes("ghost")));
  });

  // Acceptance on a real map. The file stays outside the repo (client data):
  // set FLOW_DIAG_REAL_V1_MAP to a v1 map.json to run it.
  const real = process.env.FLOW_DIAG_REAL_V1_MAP;
  it("migrates a real v1 map without loss", { skip: !real || !existsSync(real) ? "set FLOW_DIAG_REAL_V1_MAP" : false }, () => {
    const v1 = validateV1(JSON.parse(readFileSync(real!, "utf8")));
    assert.ok(v1.ok);
    const { map } = migrateV1(v1.map);
    const check = validateMap(map);
    assert.ok(check.ok, check.ok ? "" : check.errors.slice(0, 10).join("\n"));
    assert.deepEqual(migrationLosses(v1.map, map), []);
    assert.equal(map.traces.length, v1.map.flows.length);
    assert.equal(status(map).coverage.covered, (v1.map.inventory ?? []).filter((e) => (e.flows ?? []).length > 0).length);
  });
});

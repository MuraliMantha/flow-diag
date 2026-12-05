import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { deleteItems, ignoreEntries, OpError, saveArchitecture, saveInventory, saveProcess, saveTrace } from "../src/ops.js";
import { validateMap, type FlowMap } from "../src/shared/schema.js";
import { coverage } from "../src/status.js";
import { clone, sampleMap } from "./fixtures.js";

const empty = (): FlowMap => ({
  schemaVersion: 2,
  project: { name: "Empty" },
  actors: [],
  containers: [],
  domains: [],
  modules: [],
  edges: [],
  processes: [],
  traces: [],
  inventory: [],
});

function throwsWith(fn: () => unknown, pattern: RegExp) {
  assert.throws(fn, (err: unknown) => {
    assert.ok(err instanceof OpError, String(err));
    assert.ok(err.errors.some((e) => pattern.test(e)), `expected ${pattern}, got:\n${err.errors.join("\n")}`);
    return true;
  });
}

describe("save_architecture", () => {
  it("merges by id and reports what changed", () => {
    const map = sampleMap();
    const change = saveArchitecture(map, {
      containers: [{ ...map.containers[0]!, runtime: "Netlify" }, { id: "cdn", name: "CDN", kind: "storage", summary: "Static files." }],
    });
    assert.deepEqual(change.added, ["container cdn"]);
    assert.deepEqual(change.updated, ["container web"]);
    assert.equal(change.map.containers.length, map.containers.length + 1);
    assert.ok(validateMap(change.map).ok);
  });

  it("is idempotent: the same request changes nothing", () => {
    const map = sampleMap();
    const change = saveArchitecture(map, { actors: map.actors, domains: map.domains });
    assert.deepEqual([change.added, change.updated], [[], []]);
  });

  it("merges edges by from + to + kind", () => {
    const one = saveArchitecture(sampleMap(), { edges: [{ from: "api", to: "ses", kind: "email" }] });
    const two = saveArchitecture(one.map, { edges: [{ from: "api", to: "ses", kind: "email", label: "SMTP" }] });
    assert.equal(two.map.edges.length, 1);
    assert.deepEqual(two.updated, ["edge api>ses:email"]);
  });

  it("asks to regroup above 20 domains, unless forced with a reason", () => {
    const map = sampleMap();
    const domains = Array.from({ length: 21 }, (_, i) => ({ ...map.domains[0]!, id: `d${i}`, name: `D${i}` }));
    throwsWith(() => saveArchitecture(map, { domains }), /Merge closely related apps into 7-15 business domains/);
    throwsWith(() => saveArchitecture(map, { domains, force: true }), /needs a reason/);
    const forced = saveArchitecture(map, { domains, force: true, reason: "Federated monorepo of 23 teams" });
    assert.match(forced.warnings[0]!, /Forced 23 domains/);
  });

  it("rejects the same id twice in one request", () => {
    const map = sampleMap();
    throwsWith(() => saveArchitecture(map, { actors: [map.actors[0]!, map.actors[0]!] }), /appears twice/);
  });
});

describe("save_inventory", () => {
  it("matches by kind + name and keeps ignore marks", () => {
    const map = sampleMap();
    const change = saveInventory(map, [
      { kind: "endpoint", name: "get /health", area: "platform", code: "server/routes.ts:2" },
      { kind: "page", name: "/cart", area: "orders" },
    ]);
    assert.deepEqual(change.added, ["page /cart"]);
    const health = change.map.inventory.find((e) => e.name.toLowerCase() === "get /health")!;
    assert.deepEqual(health.ignored, { reason: "health check" });
  });

  it("replace_area removes entries that are gone, and their coverage", () => {
    const change = saveInventory(sampleMap(), [{ kind: "endpoint", name: "POST /api/orders", area: "orders" }], "orders");
    assert.deepEqual(change.map.inventory.filter((e) => e.area === "orders").map((e) => e.name), ["POST /api/orders"]);
    const webhook = change.map.traces.find((t) => t.id === "stripe-webhook")!;
    assert.equal(webhook.entry, undefined);
    assert.deepEqual(webhook.covers, []);
    assert.match(change.warnings[0]!, /Removed 2 entries/);
    assert.ok(validateMap(change.map).ok);
  });
});

describe("save_trace", () => {
  const trace = () => {
    const t = clone(sampleMap().traces[0]!);
    return { ...t, id: "checkout-2", entry: "post /api/orders" as string, covers: ["GET /api/products"] as string[] };
  };

  it("is gated on the architecture (1 actor, 2 containers, 1 domain)", () => {
    throwsWith(() => saveTrace(empty(), trace()), /Save at least 1 actor, at least 2 containers, at least 1 domain/);
  });

  it("resolves entry and covers by name and marks them covered", () => {
    const change = saveTrace(sampleMap(), trace());
    const t = change.map.traces.find((x) => x.id === "checkout-2")!;
    assert.deepEqual(t.entry, { kind: "endpoint", name: "POST /api/orders" });
    assert.deepEqual(t.covers.map((c) => c.name), ["POST /api/orders", "GET /api/products"]);
    assert.equal(coverage(change.map).uncovered.length, 0);
  });

  it("rejects unknown entries with a suggestion, and ambiguous names", () => {
    throwsWith(() => saveTrace(sampleMap(), { ...trace(), entry: "POST /api/order" }), /is not in the inventory; did you mean 'post \/api\/orders'\?/);
    const map = sampleMap();
    map.inventory.push({ kind: "page", name: "POST /api/orders" });
    throwsWith(() => saveTrace(map, trace()), /matches 2 inventory entries \(endpoint, page\); pass \{ "kind"/);
  });

  it("warns about traces with nothing verified, or only 'call' hops", () => {
    const t = trace();
    t.steps = t.steps.map((s) => ({ ...s, kind: "call" as const, confidence: "likely" as const, code: undefined }));
    const { warnings } = saveTrace(sampleMap(), t);
    assert.ok(warnings.some((w) => /0 verified steps/.test(w)));
    assert.ok(warnings.some((w) => /every hop is 'call'/.test(w)));
  });
});

describe("save_process", () => {
  it("is gated on a trace in the same area", () => {
    const p = { ...clone(sampleMap().processes[0]!), area: "catalogue" };
    throwsWith(() => saveProcess(sampleMap(), p), /no trace in area 'catalogue' yet; .*areas with traces: orders/);
  });

  it("derives the process's traces from implementedBy", () => {
    const p = clone(sampleMap().processes[0]!);
    delete p.traces;
    const change = saveProcess(sampleMap(), { ...p, id: "pay-2" });
    assert.deepEqual(change.map.processes.find((x) => x.id === "pay-2")!.traces, ["checkout", "stripe-webhook"]);
  });

  it("warns when a decision has no failure path", () => {
    const p = clone(sampleMap().processes[0]!);
    p.nodes = p.nodes.map((n) => (n.id === "unpaid" ? { ...n, type: "end" as const } : n));
    assert.ok(saveProcess(sampleMap(), p).warnings.some((w) => /no 'failure' end/.test(w)));
  });
});

describe("ignore_entries", () => {
  it("marks entries ignored, so they count as covered", () => {
    const map = sampleMap();
    map.traces[0]!.covers = [];
    map.traces[0]!.entry = { kind: "endpoint", name: "GET /api/products" };
    const before = coverage(map).uncovered.length;
    const change = ignoreEntries(map, ["POST /api/orders"], "legacy route");
    assert.equal(coverage(change.map).uncovered.length, before - 1);
  });
});

describe("delete", () => {
  it("refuses while something requires the item", () => {
    throwsWith(() => deleteItems(sampleMap(), "domains", ["orders"]), /module order-service is in domain orders/);
    throwsWith(() => deleteItems(sampleMap(), "containers", ["ses"], true), /trace stripe-webhook step 5 uses it/);
  });

  it("asks for cascade when only optional references remain, then removes them", () => {
    throwsWith(() => deleteItems(sampleMap(), "traces", ["checkout"]), /process pay-for-order links to it.*cascade: true/);
    const change = deleteItems(sampleMap(), "traces", ["checkout"], true);
    const p = change.map.processes[0]!;
    assert.deepEqual(p.traces, ["stripe-webhook"]);
    assert.equal(p.nodes.find((n) => n.id === "pay")!.implementedBy?.length, 0);
    assert.ok(validateMap(change.map).ok);
  });

  it("deletes inventory entries by name and drops their coverage", () => {
    const change = deleteItems(sampleMap(), "inventory", ["send_receipt"], true);
    assert.ok(!change.map.inventory.some((e) => e.name === "send_receipt"));
    assert.ok(validateMap(change.map).ok);
  });

  it("does not confuse a trace id with a box id", () => {
    const map = sampleMap();
    map.traces[0]!.id = "orders";
    map.processes[0]!.traces = ["orders", "stripe-webhook"];
    map.processes[0]!.nodes[1]!.implementedBy = [{ trace: "orders", steps: [1] }];
    const change = deleteItems(map, "traces", ["orders"], true);
    assert.equal(change.map.domains.length, 2);
    assert.ok(change.map.modules.every((m) => m.domain));
  });

  it("names unknown ids", () => {
    throwsWith(() => deleteItems(sampleMap(), "modules", ["recepts"]), /no item with id 'recepts'; did you mean 'receipts'/);
    throwsWith(() => deleteItems(sampleMap(), "inventory", ["send_reciept"]), /^ids: 'send_reciept' is not in the inventory; did you mean 'send_receipt'\?\.?$/);
  });
});

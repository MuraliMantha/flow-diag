import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { diffCounts, diffIsEmpty, diffMaps, formatDiff } from "../src/shared/diff.js";
import { areaCoverage, inventoryRows } from "../src/shared/inventory.js";
import { architectureMarkdown, architectureMermaid, processMermaid, traceMermaid } from "../src/shared/mermaid.js";
import type { FlowMap } from "../src/shared/schema.js";
import { buildIndex, search } from "../src/shared/search.js";
import { clone, sampleMap } from "./fixtures.js";

const shop = JSON.parse(readFileSync(new URL("../examples/shop/.flow-diag/map.json", import.meta.url), "utf8")) as FlowMap;

describe("global search", () => {
  const map = sampleMap();
  const index = buildIndex(map);

  it("an endpoint path, with or without the method or a trailing slash, lands on its trace first", () => {
    for (const q of ["/api/orders", "/api/orders/", "POST /api/orders"]) {
      const groups = search(index, q);
      const top = groups[0]!.hits[0]!;
      assert.equal(top.item.target.view, "trace", q);
      assert.deepEqual(top.item.target, { view: "trace", id: "checkout" }, q);
    }
  });

  it("finds modules by file path, traces by function names in their steps, processes by step labels", () => {
    const first = (q: string) => search(index, q)[0]!.hits[0]!.item;
    assert.equal(first("server/payments").key, "module:payments");
    assert.equal(first("markPaid").key, "trace:stripe-webhook");
    assert.equal(first("receipt by email").key, "process:pay-for-order");
    assert.equal(first("send_receipt").type, "trace");
  });

  it("an untraced entry opens the inventory, an ignored one says so", () => {
    const hit = search(index, "GET /health").flatMap((g) => g.hits).find((h) => h.item.type === "entry")!;
    assert.deepEqual(hit.item.target, { view: "inventory", query: "GET /health" });
    assert.match(hit.item.sub!, /ignored/);
  });

  it("groups by type, caps each group and reports the total", () => {
    const groups = search(index, "o", 2);
    assert.ok(groups.length > 1);
    for (const g of groups) {
      assert.ok(g.hits.length <= 2);
      assert.ok(g.total >= g.hits.length);
      assert.ok(g.hits.every((h) => h.item.type === g.type));
    }
    assert.deepEqual(search(index, "   "), []);
    assert.deepEqual(search(index, "zzzz-nothing"), []);
  });
});

describe("inventory table", () => {
  it("rows carry their traces and a status; stale beats covered", () => {
    const map = sampleMap();
    const rows = inventoryRows(map);
    const by = Object.fromEntries(rows.map((r) => [r.name, r]));
    assert.deepEqual(by["POST /api/orders"]!.traces, ["checkout"]);
    assert.equal(by["POST /api/orders"]!.status, "covered");
    assert.equal(by["GET /health"]!.status, "ignored");
    assert.equal(by["GET /health"]!.note, "health check");
    assert.equal(by["GET /health"]!.upkeep, true);
    assert.equal(by["GET /api/products"]!.upkeep, false);
    assert.equal(by["GET /api/products"]!.status, "uncovered");
    const stale = inventoryRows(map, new Map([["server/routes.ts:10", "file not found"]]));
    const s = stale.find((r) => r.name === "POST /api/orders")!;
    assert.equal(s.status, "stale");
    assert.equal(s.note, "file not found");
  });

  it("coverage per area counts ignored entries as covered", () => {
    const map = sampleMap();
    const cov = areaCoverage(map, inventoryRows(map));
    const total = cov.reduce((n, a) => n + a.total, 0);
    assert.equal(total, map.inventory.length);
    const platform = cov.find((a) => a.area === "platform")!;
    assert.equal(platform.covered, platform.total);
    const cat = cov.find((a) => a.area === "catalogue")!;
    assert.equal(cat.name, "Catalogue");
    assert.equal(cat.covered, 0);
  });
});

describe("mermaid export", () => {
  const map = sampleMap();

  it("containers: a flowchart with the system as a subgraph, async lines dotted, every id safe", () => {
    const m = architectureMermaid(map, 1);
    assert.match(m, /^flowchart TB\n/);
    assert.match(m, /subgraph n_\d+_Shop\["Shop"\]/);
    assert.match(m, /-\.->\|"webhook · 1"\|/);
    assert.match(m, /\[\("Postgres<br\/>database"\)\]/);
    for (const line of m.split("\n")) {
      const ids = line.match(/^\s+(n_[^\s[({]+)/);
      if (ids) assert.match(ids[1]!, /^[A-Za-z0-9_]+$/);
    }
    assert.equal((m.match(/subgraph/g) ?? []).length, (m.match(/^\s+end$/gm) ?? []).length);
  });

  it("escapes quotes and angle brackets in labels", () => {
    const m = clone(map);
    m.containers[0]!.name = 'Store "front" <web>';
    const out = architectureMermaid(m, 1);
    assert.match(out, /Store #quot;front#quot; #lt;web#gt;/);
    assert.ok(!out.includes('"front"'));
  });

  it("trace: a sequence diagram with third parties last, async arrows, a 'later' note, returns and likely steps", () => {
    const t = traceMermaid(map, map.traces.find((x) => x.id === "stripe-webhook")!);
    const lines = t.split("\n");
    assert.equal(lines[0], "sequenceDiagram");
    const parts = lines.filter((l) => /^\s+(participant|actor) /.test(l));
    assert.match(parts.at(-1)!, /AWS SES/);
    assert.match(parts.at(-2)!, /Stripe \(webhooks\)/);
    assert.ok(lines.some((l) => /p\d+-\)p\d+: 1\. checkout\.session\.completed/.test(l)));
    assert.equal(lines.filter((l) => l.includes("Note over")).length, 2);
    assert.ok(lines.some((l) => l.endsWith("(likely)")));
    const c = traceMermaid(map, map.traces.find((x) => x.id === "checkout")!);
    assert.ok(c.includes("-->>"));
    assert.match(c, /actor p1 as Customer/);
  });

  it("conditions become opt blocks; ';' and '#' never reach a message", () => {
    const m = clone(map);
    const t = m.traces[0]!;
    t.steps[1]!.condition = "coupon; #1";
    t.steps[1]!.label = "POST /api; #x";
    const out = traceMermaid(m, t);
    assert.match(out, /opt only when coupon, 1/);
    assert.equal((out.match(/^\s+opt /gm) ?? []).length, (out.match(/^\s+end$/gm) ?? []).length);
    for (const line of out.split("\n").slice(1)) assert.ok(!line.includes("#") && !line.slice(line.indexOf(":") + 1).includes(";"), line);
  });

  it("process: lanes as subgraphs, decisions with labelled branches, failures styled", () => {
    const p = processMermaid(map, map.processes[0]!);
    assert.match(p, /^flowchart LR\n/);
    assert.equal((p.match(/subgraph lane/g) ?? []).length, 3);
    assert.match(p, /s_ok\{"Payment succeeds\?"\}/);
    assert.match(p, /s_ok -->\|"Yes"\| s_paid/);
    assert.match(p, /s_ok -->\|"No"\| s_unpaid/);
    assert.match(p, /class s_unpaid failure/);
    // The 'end' keyword can never be a node id.
    assert.ok(!/^\s+end\[/m.test(p));
  });

  it("markdown: overview, both architecture levels, and a section per domain with its processes and traces", () => {
    const md = architectureMarkdown(shop);
    assert.match(md, /^# Example Shop: architecture\n/);
    assert.equal((md.match(/```mermaid/g) ?? []).length, (md.match(/^```$/gm) ?? []).length);
    for (const d of shop.domains) assert.ok(md.includes(`## ${d.name}`), d.name);
    assert.ok(md.includes("### Process: Customer buys their cart"));
    assert.ok(md.includes("#### Trace: Stripe confirms a payment"));
    for (const t of shop.traces) assert.ok(md.includes(`Trace: ${t.name}`), t.name);
  });
});

describe("map diff", () => {
  it("lists added, removed and changed items and connections", () => {
    const before = sampleMap();
    const after = clone(before);
    after.containers.push({ id: "search", name: "Search", kind: "service", summary: "Full-text search." });
    after.modules = after.modules.filter((m) => m.id !== "products");
    after.inventory = after.inventory.filter((e) => e.module !== "products");
    after.containers.find((c) => c.id === "api")!.tech = "Fastify";
    after.traces[1]!.steps[4]!.to = "stripe";
    const d = diffMaps(before, after);
    assert.deepEqual(d.containers.added.map((x) => x.id), ["search"]);
    assert.deepEqual(d.modules.removed.map((x) => x.id), ["products"]);
    assert.deepEqual(d.containers.changed, [{ id: "api", name: "API server", fields: ["tech"] }]);
    assert.deepEqual(d.traces.changed.map((x) => x.fields), [["steps"]]);
    assert.deepEqual(d.connections.added.map((x) => x.id), ["c:worker>c:stripe:email"]);
    assert.deepEqual(d.connections.removed.map((x) => x.id), ["c:worker>c:ses:email"]);
    const text = formatDiff(d);
    assert.match(text, /^\d+ added, \d+ removed, \d+ changed\./);
    assert.match(text, /\+ Search \(search\)/);
    assert.match(text, /- Products \(products\)/);
    assert.match(text, /~ API server \(api\): tech/);
    assert.deepEqual(diffCounts(d), { added: 2, removed: 3, changed: 2 });
  });

  it("key order and identical maps are not differences", () => {
    const a = sampleMap();
    const reorder = (v: unknown): unknown =>
      Array.isArray(v) ? v.map(reorder) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, reorder(x)])) : v;
    const b = reorder(a) as FlowMap;
    assert.notEqual(JSON.stringify(a), JSON.stringify(b));
    assert.ok(diffIsEmpty(diffMaps(a, sampleMap())));
    assert.ok(diffIsEmpty(diffMaps(a, b)));
    assert.equal(formatDiff(diffMaps(a, a)), "No differences.\n");
  });
});

describe("compare on the architecture map", () => {
  it("brings removed boxes back as ghosts and marks added, removed and changed boxes", async () => {
    const { architectureGraph } = await import("../src/shared/arch.js");
    const { archMarks, withRemoved } = await import("../src/shared/diff.js");
    const before = sampleMap();
    const after = clone(before);
    after.containers = after.containers.filter((c) => c.id !== "ses");
    after.traces[1]!.steps[4]!.to = "stripe";
    after.containers.push({ id: "search", name: "Search", kind: "service", summary: "Search." });
    after.containers.find((c) => c.id === "api")!.tech = "Fastify";
    const d = diffMaps(before, after);
    const union = withRemoved(after, before, d);
    assert.ok(union.containers.some((c) => c.id === "ses"));
    const g = architectureGraph(union, 1);
    const marks = archMarks(g.nodes, d);
    assert.equal(marks.get("c:ses"), "removed");
    assert.equal(marks.get("c:search"), "added");
    assert.equal(marks.get("c:api"), "changed");
    assert.equal(marks.get("c:postgres"), undefined);
    assert.equal(withRemoved(before, before, diffMaps(before, before)), before);
  });
});

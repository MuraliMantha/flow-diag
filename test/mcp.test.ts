import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mapPath, readMap } from "../src/store.js";
import { sampleMap, sampleMapV1 } from "./fixtures.js";

let tmp: string;
let project: string;
let client: Client;

type TextResult = { content: Array<{ type: string; text?: string }>; isError?: boolean };
const textOf = (r: unknown) => (r as TextResult).content[0]?.text ?? "";

async function call(name: string, args: Record<string, unknown> = {}): Promise<{ text: string; isError: boolean }> {
  const r = (await client.callTool({ name, arguments: args })) as TextResult;
  return { text: textOf(r), isError: r.isError === true };
}

async function ok(name: string, args: Record<string, unknown> = {}): Promise<string> {
  const r = await call(name, args);
  assert.equal(r.isError, false, `${name} failed:\n${r.text}`);
  return r.text;
}

before(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "flow-diag-mcp-"));
  project = path.join(tmp, "shop");
  await mkdir(project);
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["--import", "tsx", path.resolve("src/cli.ts"), "mcp"],
    env: {
      ...(process.env as Record<string, string>),
      FLOW_DIAG_HOME: path.join(tmp, "home"),
      FLOW_DIAG_PROJECT_DIR: project,
    },
    stderr: "ignore",
  });
  client = new Client({ name: "flow-diag-test", version: "1.0.0" });
  await client.connect(transport);
});

after(async () => {
  await client?.close();
  await rm(tmp, { recursive: true, force: true });
});

describe("MCP server v2", () => {
  const s = sampleMap();

  it("lists the v2 tools and the prompt", async () => {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), ["check_refs", "delete", "explain", "export", "get_map", "get_plain_todo", "get_status", "ignore_entries", "impact", "mark_checked", "open_map", "refresh_links", "save_architecture", "save_inventory", "save_plain", "save_process", "save_trace", "setup", "spot_check"]);
    const { prompts } = await client.listPrompts();
    assert.ok(prompts.some((p) => p.name === "map_project"));
  });

  it("explains how to start when there is no map", async () => {
    assert.match(await ok("get_status"), /No map yet.*Start at phase 1/s);
    const early = await call("save_trace", { trace: { ...s.traces[0], entry: "POST /api/orders" } });
    assert.ok(early.isError);
    assert.match(early.text, /no map yet. Start with save_architecture/i);
  });

  it("saves the architecture and creates the map", async () => {
    const out = await ok("save_architecture", {
      project: s.project,
      actors: s.actors,
      containers: s.containers,
      domains: s.domains,
      modules: s.modules,
    });
    assert.match(out, /Added \(15\)/);
    assert.match(out, /Next: Phase 5 \(inventory\)/);
    const saved = await readMap(project);
    assert.ok(saved.status === "ok" && saved.map.project.name === "Shop");
    assert.match(saved.status === "ok" ? saved.map.generator ?? "" : "", /flow-diag-test/);
  });

  it("gates processes on traces", async () => {
    const r = await call("save_process", { process: s.processes[0] });
    assert.ok(r.isError);
    assert.match(r.text, /no trace in area 'orders' yet/);
  });

  it("saves the inventory, traces (by entry name) and the process", async () => {
    await ok("save_inventory", { entries: s.inventory.filter((e) => e.area === "orders") });
    await ok("save_inventory", { entries: s.inventory.filter((e) => e.area !== "orders") });
    await ok("save_trace", { trace: { ...s.traces[0], entry: "POST /api/orders", covers: [] } });
    const webhook = await ok("save_trace", { trace: { ...s.traces[1], entry: "POST /webhooks/stripe", covers: ["send_receipt"] } });
    assert.match(webhook, /coverage 4\/5/);
    await ok("save_process", { process: s.processes[0] });
    await ok("ignore_entries", { entries: ["GET /api/products"], reason: "covered by the CDN" });
  });

  it("reports every phase complete", async () => {
    const status = await ok("get_status");
    assert.doesNotMatch(status, /\[ \]/, status);
    assert.match(status, /Next: All phases complete/);
    assert.match(status, /orders: 3\/3 \(done\)/);
  });

  it("rejects a bad write completely and leaves the file untouched", async () => {
    const before = await readFile(mapPath(project), "utf8");
    const bad = { ...s.traces[0], id: "broken", entry: "POST /api/orders", steps: [s.traces[0]!.steps[0], { ...s.traces[0]!.steps[1], to: "order-servce" }] };
    const r = await call("save_trace", { trace: bad });
    assert.ok(r.isError);
    assert.match(r.text, /did you mean 'order-service'/);
    assert.equal(await readFile(mapPath(project), "utf8"), before);
  });

  it("leaves the file byte-for-byte unchanged when nothing changes", async () => {
    const before = await readFile(mapPath(project), "utf8");
    const out = await ok("save_architecture", { actors: s.actors, containers: s.containers });
    assert.match(out, /No changes/);
    assert.equal(await readFile(mapPath(project), "utf8"), before);
  });

  it("reads sections and items", async () => {
    const all = await ok("get_map");
    assert.match(all, /"inventory": "5 entries/);
    const one = await ok("get_map", { section: "traces", ids: ["stripe-webhook"] });
    assert.match(one, /checkout.session.completed/);
    assert.doesNotMatch(one, /"id": "checkout"/);
  });

  it("exports Mermaid for a view and a Markdown document", async () => {
    const seq = await ok("export", { format: "mermaid", view: "trace", id: "stripe-webhook" });
    assert.match(seq, /^```mermaid\nsequenceDiagram\n/);
    const arch = await ok("export", { format: "mermaid" });
    assert.match(arch, /flowchart TB/);
    const unknown = await call("export", { format: "mermaid", view: "process", id: "nope" });
    assert.ok(unknown.isError);
    assert.match(unknown.text, /Unknown process 'nope'. Processes: pay-for-order/);
    const md = await ok("export", { format: "markdown" });
    assert.match(md, /ARCHITECTURE\.md/);
    const doc = await readFile(path.join(project, ".flow-diag", "export", "ARCHITECTURE.md"), "utf8");
    assert.match(doc, /^# Shop: architecture/);
  });

  it("explains, reports impact, repairs links and marks code as checked", async () => {
    assert.match(await ok("explain", { query: "checkout" }), /Where in the code:/);
    assert.match(await ok("explain", { query: "zebra crossing" }), /^Unknown/);
    const impact = await ok("impact", { files: ["nowhere/at/all.ts"] });
    assert.match(impact, /Impact unknown[\s\S]*nowhere\/at\/all\.ts/);
    assert.ok((await call("impact", { files: ["../outside.ts"] })).isError);
    assert.match(await ok("refresh_links", { dry_run: true }), /Can move \d+ links?/);
    assert.ok((await call("mark_checked", { traces: ["nope"] })).isError);
    assert.match(await ok("mark_checked", { traces: ["checkout"] }), /still to review|up to date|Nothing left/);
    assert.match(await ok("export", { format: "checklist", id: "pay-for-order" }), /^# Test checklist[\s\S]*- \[ \]/);
  });

  it("deletes with reference checks", async () => {
    const refused = await call("delete", { section: "traces", ids: ["checkout"] });
    assert.ok(refused.isError);
    assert.match(refused.text, /cascade: true/);
    await ok("delete", { section: "edges", ids: ["web>api:http"] });
  });

  it("upgrades a v1 file on the first save, and says so", async () => {
    const old = path.join(tmp, "old");
    await mkdir(path.join(old, ".flow-diag"), { recursive: true });
    await writeFile(mapPath(old), JSON.stringify(sampleMapV1()));
    const status = await ok("get_status", { project_dir: old });
    assert.match(status, /format v1 and was upgraded in memory/);
    assert.match(status, /Needs regrouping/);
    const out = await ok("save_architecture", {
      project_dir: old,
      domains: [{ id: "commerce", name: "Commerce", summary: "Orders.", containers: ["api"] }],
    });
    assert.match(out, /Upgraded the map file to format v2/);
    const raw = JSON.parse(await readFile(mapPath(old), "utf8")) as { schemaVersion: number };
    assert.equal(raw.schemaVersion, 2);
  });
});

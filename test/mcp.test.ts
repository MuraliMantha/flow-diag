import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { readMap } from "../src/store.js";
import { sampleMap } from "./fixtures.js";

let tmp: string;
let project: string;
let client: Client;

type TextResult = { content: Array<{ type: string; text?: string }>; isError?: boolean };
const textOf = (r: unknown) => ((r as TextResult).content[0]?.text ?? "");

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

describe("MCP server", () => {
  it("lists the four tools and the prompt", async () => {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), ["get_map", "open_map", "save_flow", "save_map"]);
    const { prompts } = await client.listPrompts();
    assert.ok(prompts.some((p) => p.name === "map_project"));
  });

  it("explains how to start when there is no map", async () => {
    const result = await client.callTool({ name: "get_map", arguments: {} });
    assert.match(textOf(result), /No map yet/);
  });

  it("returns validation errors instead of saving a broken map", async () => {
    const bad = sampleMap();
    bad.flows[0]!.steps[1]!.module = "ghost";
    const result = (await client.callTool({ name: "save_map", arguments: { map: bad } })) as TextResult;
    assert.equal(result.isError, true);
    assert.match(textOf(result), /ghost/);
    assert.equal((await readMap(project)).status, "missing");
  });

  it("saves a map and records the client as generator", async () => {
    const { schemaVersion: _v, ...map } = sampleMap();
    const result = (await client.callTool({ name: "save_map", arguments: { map } })) as TextResult;
    assert.notEqual(result.isError, true, textOf(result));
    const saved = await readMap(project);
    assert.ok(saved.status === "ok");
    assert.match(saved.map.generator ?? "", /flow-diag-test/);
  });

  it("adds and then replaces a flow incrementally, with new modules", async () => {
    const flow = {
      id: "refund",
      name: "Support refunds an order",
      steps: [
        { module: "admin", action: "Agent presses Refund." },
        { module: "orders", action: "Refund recorded." },
        { module: "stripe", action: "Refund issued." },
      ],
    };
    const admin = { id: "admin", name: "Admin app", layer: "frontend", summary: "Back office." };
    const added = (await client.callTool({ name: "save_flow", arguments: { flow, modules: [admin] } })) as TextResult;
    assert.notEqual(added.isError, true, textOf(added));
    assert.match(textOf(added), /Added flow 'refund'/);

    flow.steps.pop();
    const updated = await client.callTool({ name: "save_flow", arguments: { flow } });
    assert.match(textOf(updated), /Updated flow 'refund' \(2 steps\)/);

    const saved = await readMap(project);
    assert.ok(saved.status === "ok");
    assert.equal(saved.map.flows.length, 2);
    assert.equal(saved.map.modules.length, 7);
  });
});

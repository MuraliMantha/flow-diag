import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

// The skill's worked examples are copied by agents, so every tool call in
// them must be accepted by the real server, and together they must complete
// every phase.

const DIR = path.resolve("plugin/flow-diag/skills/map/references");
const EXAMPLES = ["example-django-celery.md", "example-nextjs-express.md"];

let tmp: string;
let client: Client;

function calls(file: string): Array<{ tool: string; args: Record<string, unknown> }> {
  const text = readFileSync(path.join(DIR, file), "utf8");
  return [...text.matchAll(/```json (\w+)\r?\n([\s\S]*?)```/g)].map((m) => ({
    tool: m[1]!,
    args: JSON.parse(m[2]!) as Record<string, unknown>,
  }));
}

before(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "flow-diag-examples-"));
  client = new Client({ name: "flow-diag-examples", version: "1.0.0" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["--import", "tsx", path.resolve("src/cli.ts"), "mcp"],
      env: { ...(process.env as Record<string, string>), FLOW_DIAG_HOME: path.join(tmp, "home") },
      stderr: "ignore",
    }),
  );
});

after(async () => {
  await client?.close();
  await rm(tmp, { recursive: true, force: true });
});

describe("skill worked examples", () => {
  for (const file of EXAMPLES) {
    it(`${file}: every call is accepted and all phases complete`, async () => {
      const project = path.join(tmp, file.replace(/\.md$/, ""));
      await mkdir(project);
      const list = calls(file);
      assert.ok(list.length >= 6, "expected a call per phase");
      for (const { tool, args } of list) {
        const r = (await client.callTool({ name: tool, arguments: { ...args, project_dir: project } })) as {
          content: Array<{ text?: string }>;
          isError?: boolean;
        };
        const text = r.content[0]?.text ?? "";
        assert.notEqual(r.isError, true, `${tool} rejected:\n${text}`);
        assert.doesNotMatch(text, /Warnings/, `${tool} warned:\n${text}`);
      }
      const status = (await client.callTool({ name: "get_status", arguments: { project_dir: project } })) as {
        content: Array<{ text?: string }>;
      };
      const text = status.content[0]?.text ?? "";
      assert.match(text, /All phases complete/, text);
    });
  }
});

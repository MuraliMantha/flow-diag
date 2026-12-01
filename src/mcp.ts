import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { MAPPING_GUIDE, SERVER_INSTRUCTIONS } from "./guide.js";
import { flowSchema, mapShape, moduleSchema, SCHEMA_VERSION, type FlowMap } from "./shared/schema.js";
import { readMap, registerProject, resolveProjectRoot, writeMap } from "./store.js";
import { PRODUCT, VERSION } from "./version.js";
import { buildViewerLink, ensureViewer, openBrowser, resolvePort, sendFocus } from "./viewer.js";

type ToolResult = { content: Array<{ type: "text"; text: string }>; isError?: boolean };

const text = (value: string, isError = false): ToolResult => ({
  content: [{ type: "text", text: value }],
  ...(isError ? { isError: true } : {}),
});

const projectDirArg = z
  .string()
  .optional()
  .describe("Absolute path of the project root. Defaults to the project the agent was started in.");

function describeMap(map: FlowMap): string {
  return `${map.project.name}: ${map.modules.length} modules, ${map.flows.length} flows`;
}

function errorList(errors: string[]): string {
  const shown = errors.slice(0, 40).map((e) => `- ${e}`);
  if (errors.length > shown.length) shown.push(`- ...and ${errors.length - shown.length} more`);
  return shown.join("\n");
}

async function guarded(work: () => Promise<ToolResult>): Promise<ToolResult> {
  try {
    return await work();
  } catch (err) {
    return text(`Error: ${(err as Error).message}`, true);
  }
}

export async function runMcpServer(): Promise<void> {
  const server = new McpServer(
    { name: PRODUCT, title: "flow-diag", version: VERSION },
    { instructions: SERVER_INSTRUCTIONS },
  );

  const generator = () => {
    const client = server.server.getClientVersion();
    return client?.name ? `${PRODUCT} ${VERSION} via ${client.name}` : `${PRODUCT} ${VERSION}`;
  };

  server.registerTool(
    "get_map",
    {
      title: "Get architecture map",
      description:
        "Read the project's current flow-diag map (.flow-diag/map.json): its modules and request flows. Call this before changing the map.",
      inputSchema: { project_dir: projectDirArg },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ project_dir }) =>
      guarded(async () => {
        const root = await resolveProjectRoot(project_dir);
        const result = await readMap(root);
        if (result.status === "missing") {
          return text(
            `No map yet for ${root} (expected ${result.file}).\n\nTo create one:\n${MAPPING_GUIDE}`,
          );
        }
        if (result.status === "invalid") {
          return text(
            `The map at ${result.file} exists but is invalid. Fix these and save it again with save_map:\n${errorList(result.errors)}`,
          );
        }
        return text(`${describeMap(result.map)} (saved ${result.modifiedAt})\n\n${JSON.stringify(result.map, null, 2)}`);
      }),
  );

  server.registerTool(
    "save_map",
    {
      title: "Save architecture map",
      description:
        "Replace the project's whole map with the given modules and flows. Validates ids and that every step points at a known module; on failure nothing is written and the errors are returned.",
      inputSchema: {
        project_dir: projectDirArg,
        map: mapShape.extend({ schemaVersion: z.literal(SCHEMA_VERSION).optional() }),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    ({ project_dir, map }) =>
      guarded(async () => {
        const root = await resolveProjectRoot(project_dir);
        const result = await writeMap(root, map, generator());
        if (!result.ok) return text(`Map not saved. Fix these and try again:\n${errorList(result.errors)}`, true);
        await registerProject(root, result.map.project.name);
        return text(`Saved ${describeMap(result.map)} to ${result.file}. Call open_map to show it.`);
      }),
  );

  server.registerTool(
    "save_flow",
    {
      title: "Add or update one flow",
      description:
        "Add a request flow to the existing map, or replace the flow with the same id. Also adds or updates any modules passed in `modules`. Use this for incremental updates instead of resending the whole map.",
      inputSchema: {
        project_dir: projectDirArg,
        flow: flowSchema,
        modules: z.array(moduleSchema).max(50).optional().describe("New or changed modules this flow needs."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ project_dir, flow, modules }) =>
      guarded(async () => {
        const root = await resolveProjectRoot(project_dir);
        const current = await readMap(root);
        if (current.status !== "ok") {
          return text(
            current.status === "missing"
              ? "There is no map yet. Create one with save_map first."
              : `The existing map is invalid; repair it with save_map first:\n${errorList(current.errors)}`,
            true,
          );
        }
        const map = current.map;
        const moduleIndex = new Map(map.modules.map((m, i) => [m.id, i]));
        const nextModules = [...map.modules];
        for (const m of modules ?? []) {
          const at = moduleIndex.get(m.id);
          if (at === undefined) nextModules.push(m);
          else nextModules[at] = m;
        }
        const flowAt = map.flows.findIndex((f) => f.id === flow.id);
        const nextFlows = [...map.flows];
        if (flowAt === -1) nextFlows.push(flow);
        else nextFlows[flowAt] = flow;

        const result = await writeMap(root, { ...map, modules: nextModules, flows: nextFlows }, generator());
        if (!result.ok) return text(`Flow not saved. Fix these and try again:\n${errorList(result.errors)}`, true);
        return text(
          `${flowAt === -1 ? "Added" : "Updated"} flow '${flow.id}' (${flow.steps.length} steps). ${describeMap(result.map)}.`,
        );
      }),
  );

  server.registerTool(
    "open_map",
    {
      title: "Open the map in the browser",
      description:
        "Show the map in the flow-diag viewer, optionally jumping to a flow or module. Starts the local viewer if it is not running and reuses an open browser tab when there is one.",
      inputSchema: {
        project_dir: projectDirArg,
        flow_id: z.string().optional().describe("Flow to select and play from the first step."),
        module_id: z.string().optional().describe("Module to select."),
        open_browser: z
          .boolean()
          .optional()
          .describe("Open a browser tab if none is connected. Defaults to true."),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ project_dir, flow_id, module_id, open_browser }) =>
      guarded(async () => {
        const root = await resolveProjectRoot(project_dir);
        const current = await readMap(root);
        if (current.status === "missing") return text("There is no map yet. Create one with save_map first.", true);
        const port = resolvePort();
        const viewer = await ensureViewer(port);
        const focus = await sendFocus(port, { projectDir: root, flowId: flow_id, moduleId: module_id });
        const link = buildViewerLink(port, focus.projectId, flow_id, module_id);
        const shouldOpen = open_browser !== false && focus.viewers === 0;
        if (shouldOpen) openBrowser(link);
        const where = shouldOpen
          ? "Opened it in the browser"
          : focus.viewers > 0
            ? "The open viewer tab switched to it"
            : "Viewer is ready";
        const warn = current.status === "invalid" ? " Note: the map is currently invalid; the viewer shows the errors." : "";
        return text(`${where}: ${link}${viewer.started ? " (viewer started)" : ""}.${warn}`);
      }),
  );

  server.registerPrompt(
    "map_project",
    {
      title: "Map this project's architecture",
      description: "Create or update the flow-diag map for the current project, then open it.",
      argsSchema: {
        focus: z.string().optional().describe("Optional area to concentrate on, e.g. 'billing' or 'the lesson player'."),
      },
    },
    ({ focus }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Map this project's architecture with flow-diag${focus ? `, concentrating on: ${focus}` : ""}.\n\n${MAPPING_GUIDE}`,
          },
        },
      ],
    }),
  );

  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.stderr.write(`${PRODUCT} ${VERSION} MCP server ready\n`);
}

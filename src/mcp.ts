import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { MAPPING_GUIDE, SERVER_INSTRUCTIONS } from "./guide.js";
import {
  coverage,
  flowSchema,
  inventoryEntrySchema,
  inventoryKey,
  mapShape,
  moduleSchema,
  SCHEMA_VERSION,
  type FlowMap,
  type InventoryEntry,
} from "./shared/schema.js";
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
  const cov = coverage(map);
  const covText = cov.total > 0 ? `, coverage ${cov.covered}/${cov.total}` : "";
  return `${map.project.name}: ${map.modules.length} modules, ${map.flows.length} flows${covText}`;
}

/** Drops references to journeys that no longer exist. */
function pruneInventory(inventory: InventoryEntry[] | undefined, flowIds: Set<string>): InventoryEntry[] | undefined {
  if (!inventory) return undefined;
  return inventory.map((e) => (e.flows ? { ...e, flows: e.flows.filter((id) => flowIds.has(id)) } : e));
}

function coverageReport(map: FlowMap, limit: number): string {
  const cov = coverage(map);
  if (cov.total === 0) {
    return "No inventory yet. List every page, endpoint, task, schedule, webhook and consumer with save_inventory, then trace journeys that cover them.";
  }
  const lines = [`Coverage: ${cov.covered}/${cov.total} inventory entries are in at least one journey.`, "", "By area:"];
  for (const a of cov.areas) lines.push(`- ${a.area}: ${a.covered}/${a.total}${a.covered === a.total ? " (done)" : ""}`);
  if (cov.uncovered.length === 0) {
    lines.push("", "Everything is covered. Call open_map to show the result.");
    return lines.join("\n");
  }
  lines.push("", `Not covered yet (${cov.uncovered.length}${cov.uncovered.length > limit ? `, first ${limit}` : ""}):`);
  for (const e of cov.uncovered.slice(0, limit)) {
    lines.push(`- [${e.area ?? "Other"}] ${e.kind} ${e.name}${e.code ? ` (${e.code})` : ""}`);
  }
  lines.push("", "Trace journeys for these with save_flow, listing them in `covers`, then call get_coverage again.");
  return lines.join("\n");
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
      inputSchema: {
        project_dir: projectDirArg,
        include_inventory: z
          .boolean()
          .optional()
          .describe("Also return the full inventory. Defaults to false; use get_coverage to see what is left."),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ project_dir, include_inventory }) =>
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
        const { inventory, ...rest } = result.map;
        const body = include_inventory ? result.map : rest;
        const note =
          inventory && !include_inventory
            ? `\nInventory: ${inventory.length} entries (omitted; pass include_inventory or call get_coverage).`
            : "";
        return text(`${describeMap(result.map)} (saved ${result.modifiedAt})${note}\n\n${JSON.stringify(body, null, 2)}`);
      }),
  );

  server.registerTool(
    "save_map",
    {
      title: "Save architecture map",
      description:
        "Replace the project's whole map with the given modules and flows. If `inventory` is left out, the saved inventory is kept. Validates ids and that every step points at a known module; on failure nothing is written and the errors are returned.",
      inputSchema: {
        project_dir: projectDirArg,
        map: mapShape.extend({ schemaVersion: z.literal(SCHEMA_VERSION).optional() }),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    ({ project_dir, map }) =>
      guarded(async () => {
        const root = await resolveProjectRoot(project_dir);
        let next = map;
        if (map.inventory === undefined) {
          const current = await readMap(root);
          if (current.status === "ok" && current.map.inventory) {
            const flowIds = new Set((map.flows ?? []).map((f) => f.id));
            next = { ...map, inventory: pruneInventory(current.map.inventory, flowIds) };
          }
        }
        const result = await writeMap(root, next, generator());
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
        covers: z
          .array(z.string().trim().min(1).max(160))
          .max(100)
          .optional()
          .describe("Names of the inventory entries this journey covers, e.g. ['POST /api/billing/checkout/', 'stripe_webhook']."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ project_dir, flow, modules, covers }) =>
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

        let inventory = map.inventory;
        const unknown: string[] = [];
        if (covers && covers.length > 0) {
          const wanted = new Set(covers.map((c) => c.trim().toLowerCase()));
          const matched = new Set<string>();
          inventory = (inventory ?? []).map((e) => {
            const name = e.name.trim().toLowerCase();
            if (!wanted.has(name)) return e;
            matched.add(name);
            return { ...e, flows: [...new Set([...(e.flows ?? []), flow.id])] };
          });
          for (const c of covers) if (!matched.has(c.trim().toLowerCase())) unknown.push(c);
        }

        const result = await writeMap(root, { ...map, modules: nextModules, flows: nextFlows, inventory }, generator());
        if (!result.ok) return text(`Flow not saved. Fix these and try again:\n${errorList(result.errors)}`, true);
        const warn =
          unknown.length > 0
            ? `\nNot in the inventory, so not marked as covered: ${unknown.join(", ")}. Add them with save_inventory if they are real.`
            : "";
        return text(
          `${flowAt === -1 ? "Added" : "Updated"} flow '${flow.id}' (${flow.steps.length} steps). ${describeMap(result.map)}.${warn}`,
        );
      }),
  );

  server.registerTool(
    "save_inventory",
    {
      title: "Save the code inventory",
      description:
        "Add or update inventory entries: everything in the code a journey can start from (pages, endpoints, tasks, schedules, webhooks, consumers, commands, signals). Entries are matched by kind + name and keep their coverage. Save one area at a time. Requires a map (create it with save_map first).",
      inputSchema: {
        project_dir: projectDirArg,
        entries: z.array(inventoryEntrySchema.omit({ flows: true })).min(1).max(500),
        replace_area: z
          .string()
          .optional()
          .describe("Remove this area's saved entries that are not in `entries` (use when re-scanning an area)."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ project_dir, entries, replace_area }) =>
      guarded(async () => {
        const root = await resolveProjectRoot(project_dir);
        const current = await readMap(root);
        if (current.status !== "ok") {
          return text(
            current.status === "missing"
              ? "There is no map yet. Save the modules with save_map first (flows may be empty), then the inventory."
              : `The existing map is invalid; repair it with save_map first:\n${errorList(current.errors)}`,
            true,
          );
        }
        const map = current.map;
        const incoming = new Set(entries.map(inventoryKey));
        let inventory = [...(map.inventory ?? [])];
        if (replace_area) {
          const area = replace_area.trim().toLowerCase();
          inventory = inventory.filter((e) => (e.area ?? "").toLowerCase() !== area || incoming.has(inventoryKey(e)));
        }
        const index = new Map(inventory.map((e, i) => [inventoryKey(e), i]));
        let added = 0;
        let updated = 0;
        for (const e of entries) {
          const key = inventoryKey(e);
          const at = index.get(key);
          if (at === undefined) {
            index.set(key, inventory.length);
            inventory.push(e);
            added += 1;
          } else {
            inventory[at] = { ...e, flows: inventory[at]!.flows };
            updated += 1;
          }
        }
        const result = await writeMap(root, { ...map, inventory }, generator());
        if (!result.ok) return text(`Inventory not saved. Fix these and try again:\n${errorList(result.errors)}`, true);
        return text(`Inventory: ${added} added, ${updated} updated. ${describeMap(result.map)}.`);
      }),
  );

  server.registerTool(
    "get_coverage",
    {
      title: "Get mapping coverage",
      description:
        "Report how much of the inventory is covered by journeys, per area, and list the entries not covered yet. Call it first (to resume) and after each area.",
      inputSchema: {
        project_dir: projectDirArg,
        limit: z.number().int().min(1).max(500).optional().describe("Most uncovered entries to list. Defaults to 150."),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ project_dir, limit }) =>
      guarded(async () => {
        const root = await resolveProjectRoot(project_dir);
        const current = await readMap(root);
        if (current.status === "missing") return text(`No map yet for ${root}. Start fresh:\n${MAPPING_GUIDE}`);
        if (current.status === "invalid") {
          return text(`The map at ${current.file} is invalid; repair it with save_map:\n${errorList(current.errors)}`, true);
        }
        return text(`${describeMap(current.map)}\n\n${coverageReport(current.map, limit ?? 150)}`);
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
            text: `Map this project's architecture with flow-diag${focus ? `. Only the area "${focus}": its inventory, modules and every journey in it; leave other areas alone` : ", covering everything"}.\n\n${MAPPING_GUIDE}`,
          },
        },
      ],
    }),
  );

  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.stderr.write(`${PRODUCT} ${VERSION} MCP server ready\n`);
}

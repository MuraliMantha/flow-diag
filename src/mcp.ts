import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { MAPPING_GUIDE, SERVER_INSTRUCTIONS } from "./guide.js";
import {
  DELETE_SECTIONS,
  deleteItems,
  ignoreEntries,
  OpError,
  saveArchitecture,
  saveInventory,
  savePlain,
  saveProcess,
  saveTrace,
  type Change,
} from "./ops.js";
import { mermaidFor, writeMarkdownExport } from "./export.js";
import { changesFor, changesSinceMap, markChecked, settle, stampSave } from "./changes.js";
import { checkRefs, emptyLinks, planRepair } from "./refs.js";
import { health } from "./shared/health.js";
import { plainCoverage, plainTodo } from "./shared/plain.js";
import { mapChecklist } from "./shared/checklist.js";
import { explain, explainText } from "./shared/explain.js";
import { impactHeadline, impactText } from "./shared/impact.js";
import {
  actorSchema,
  containerSchema,
  domainSchema,
  edgeSchema,
  entryRefSchema,
  inventoryEntrySchema,
  moduleSchema,
  processSchema,
  SCHEMA_VERSION,
  traceSchema,
  type FlowMap,
} from "./shared/schema.js";
import { AGENT_TEXT, planAgentText, writePlan } from "./setup.js";
import { finishSpot, readSpot, startSpot } from "./spot.js";
import { setTurnNote, turnState } from "./turn.js";
import { BIG, SPLIT_ADVICE, workBy, workText } from "./shared/work.js";
import { PHASES, status } from "./status.js";
import { MapChangedError, readMap, registerProject, resolveProjectRoot, withMap, writeMap } from "./store.js";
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

const entryArg = z.union([z.string().trim().min(1).max(160), entryRefSchema]);

function list(items: string[], max = 40): string {
  const shown = items.slice(0, max).map((e) => `- ${e}`);
  if (items.length > shown.length) shown.push(`- ...and ${items.length - shown.length} more`);
  return shown.join("\n");
}

function describeMap(map: FlowMap): string {
  const s = status(map);
  return `${map.project.name}: ${map.containers.length} containers, ${map.domains.length} domains, ${map.modules.length} modules, ${map.traces.length} traces, ${map.processes.length} processes, coverage ${s.coverage.covered}/${s.coverage.total}`;
}

async function guarded(work: () => Promise<ToolResult>): Promise<ToolResult> {
  try {
    return await work();
  } catch (err) {
    if (err instanceof OpError) return text(`Not saved. Fix these and try again:\n${list(err.errors)}`, true);
    return text(`Error: ${(err as Error).message}`, true);
  }
}

/** Read, change and save as one step. If something else saved in between, start again from the new file. */
async function saving(projectDir: string | undefined, work: (root: string) => Promise<ToolResult>): Promise<ToolResult> {
  const root = await resolveProjectRoot(projectDir);
  return withMap(root, async () => {
    for (let left = 4; ; left--) {
      try {
        return await work(root);
      } catch (err) {
        if (!(err instanceof MapChangedError) || left === 0) throw err;
      }
    }
  });
}

/** An empty map for the first write of a new project. */
function emptyMap(root: string): FlowMap {
  const name = root.split(/[\\/]/).filter(Boolean).pop() ?? "Project";
  return {
    schemaVersion: SCHEMA_VERSION,
    project: { name },
    actors: [],
    containers: [],
    domains: [],
    modules: [],
    edges: [],
    processes: [],
    traces: [],
    inventory: [],
  };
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

  /**
   * Read → edit → validate the whole map → write. Either the change fully
   * applies or nothing is written.
   */
  async function write(
    projectDir: string | undefined,
    edit: (map: FlowMap) => Change,
    opts: { allowNew?: boolean; mark?: string[]; warn?: (root: string, map: FlowMap) => Promise<string[]>; project?: { name: string; description?: string; repoUrl?: string; ignore?: string[] } } = {},
  ): Promise<ToolResult> {
    return saving(projectDir, async (root) => {
    const current = await readMap(root);
    if (current.status === "invalid") {
      return text(`The map at ${current.file} is invalid, so nothing can be added to it yet. Errors:\n${list(current.errors)}`, true);
    }
    if (current.status === "missing" && !opts.allowNew) {
      return text("There is no map yet. Start with save_architecture (phases 1-4).", true);
    }
    let base = current.status === "ok" ? current.map : emptyMap(root);
    if (opts.project) base = { ...base, project: { ...base.project, ...opts.project } };
    const change = edit(base);
    const stamped = await stampSave(root, current.status === "ok" ? current.map : null, change.map, opts.mark);
    const result = await writeMap(root, stamped, generator(), current);
    if (!result.ok) return text(`Not saved. Fix these and try again:\n${list(result.errors)}`, true);
    await registerProject(root, result.map.project.name);

    const s = status(result.map);
    const lines: string[] = [];
    if (current.status === "ok" && current.migrated) lines.push("Upgraded the map file to format v2.");
    if (!result.changed) lines.push("No changes: the map already matches.");
    if (change.added.length) lines.push(`Added (${change.added.length}): ${change.added.slice(0, 30).join(", ")}${change.added.length > 30 ? ", ..." : ""}`);
    if (change.updated.length) lines.push(`Updated (${change.updated.length}): ${change.updated.slice(0, 30).join(", ")}${change.updated.length > 30 ? ", ..." : ""}`);
    const warnings = [...change.warnings, ...((await opts.warn?.(root, result.map).catch(() => [])) ?? [])];
    if (warnings.length) lines.push(`Warnings:\n${list(warnings)}`);
    lines.push(describeMap(result.map));
    lines.push(`Next: ${s.next}`);
    return text(lines.join("\n"));
    });
  }

  /** The project and its map, or a readable error. */
  async function loaded(projectDir: string | undefined) {
    const root = await resolveProjectRoot(projectDir);
    const current = await readMap(root);
    if (current.status === "missing") throw new Error("There is no map yet. Start with get_status.");
    if (current.status === "invalid") throw new Error(`The map at ${current.file} is invalid:\n${list(current.errors)}`);
    return { root, map: current.map, current };
  }

  // --- read ----------------------------------------------------------------

  server.registerTool(
    "get_status",
    {
      title: "Get mapping status",
      description:
        "Where the map stands: which phase is complete (context, containers, domains, modules, inventory, traces, processes), coverage per area, uncovered entry points (paged), traces without a process, warnings and stale code references. Call it first to resume, and whenever you finish a phase.",
      inputSchema: {
        project_dir: projectDirArg,
        offset: z.number().int().min(0).optional().describe("Skip this many uncovered entries (paging)."),
        limit: z.number().int().min(1).max(500).optional().describe("Most uncovered entries to list. Default 100."),
        area: z.string().optional().describe("Only list uncovered entries, and code paths to re-read, in this area."),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ project_dir, offset, limit, area }) =>
      guarded(async () => {
        const root = await resolveProjectRoot(project_dir);
        const current = await readMap(root);
        if (current.status === "missing") return text(`No map yet for ${root}. Start at phase 1.\n\n${MAPPING_GUIDE}`);
        if (current.status === "invalid") return text(`The map at ${current.file} is invalid:\n${list(current.errors)}`, true);
        const map = current.map;
        const s = status(map);
        const refs = await checkRefs(root, map);
        const out: string[] = [describeMap(map)];
        if (current.migrated) {
          out.push(`\nThis map is in format v1 and was upgraded in memory (the file is rewritten on the next save). To do:\n${list(current.migrated.todo)}`);
        }
        out.push("\nPhases:");
        for (const p of s.phases) out.push(`${p.done ? "[x]" : "[ ]"} ${PHASES.indexOf(p.phase) + 1}. ${p.phase}: ${p.detail}`);
        out.push(`\nNext: ${s.next}`);
        if (s.coverage.total > 0) {
          out.push("\nCoverage by area:");
          for (const a of s.coverage.areas) out.push(`- ${a.area}: ${a.covered}/${a.total}${a.covered === a.total ? " (done)" : ""}`);
        }
        const changes = await changesSinceMap(root, map).catch(() => null);
        const inArea = (a: string | undefined) => !area || (a ?? "").toLowerCase() === area.toLowerCase();
        const review = changes?.tracked ? changes.impact.traces.filter((t) => t.reach === "lines") : [];
        const size: string[] = [];
        if (s.coverage.uncovered.length) size.push(workText(workBy(map, s.coverage.uncovered.map((e) => e.area ?? "Other")), "entry point to trace", "entry points to trace"));
        if (review.length) size.push(workText(workBy(map, review.map((t) => t.area)), "code path to re-read", "code paths to re-read"));
        if (size.length) out.push(`\nSize of the work left:\n${list(size)}${s.coverage.uncovered.length + review.length >= BIG ? `\n${SPLIT_ADVICE}` : ""}`);
        const uncovered = s.coverage.uncovered.filter((e) => !area || (e.area ?? "").toLowerCase() === area.toLowerCase());
        if (uncovered.length > 0) {
          const from = offset ?? 0;
          const page = uncovered.slice(from, from + (limit ?? 100));
          out.push(`\nNot covered (${uncovered.length}${area ? ` in ${area}` : ""}; showing ${from + 1}-${from + page.length}):`);
          out.push(list(page.map((e) => `[${e.area ?? "Other"}] ${e.kind} ${e.name}${e.code ? ` (${e.code})` : ""}`), 500));
        }
        if (s.tracesWithoutProcess.length && map.processes.length) out.push(`\nTraces not linked to a process (${s.tracesWithoutProcess.length}):\n${list(s.tracesWithoutProcess, 30)}`);
        if (s.processesWithoutTraces.length) out.push(`\nProcesses with no trace: ${s.processesWithoutTraces.join(", ")}`);
        if (refs.noSource) out.push(`
None of the ${refs.checked} code references exist under this project directory; check project_dir.`);
        else if (refs.stale.length) out.push(`\nStale code references (${refs.stale.length} of ${refs.checked}); run check_refs for the full list.`);
        if (!refs.noSource && refs.empty.length) out.push(`\n${refs.empty.length} code references point at an empty line, a comment or a bracket; run check_refs for the list and cite the right line.`);
        const plain = plainCoverage(map);
        if (map.processes.length) out.push(`\nPlain words for readers who do not code: ${plain.percent}% written (journey boxes ${plain.boxes.done}/${plain.boxes.total}, code steps ${plain.steps.done}/${plain.steps.total}, parts ${plain.parts.done}/${plain.parts.total}).${plain.percent < 100 ? " Write the rest with get_plain_todo and save_plain." : ""}`);
        if (changes) {
          const h = health(changes, refs);
          out.push(`\nMap status: ${h.text}. ${h.detail}`);
        }
        if (review.length) {
          const mine = review.filter((t) => inArea(t.area));
          out.push(`\nCode changed since the map was checked. ${impactHeadline(changes!.impact)}\nTraces to re-read (${mine.length}${area ? ` in ${area}` : ""}); then save_trace, or mark_checked if they are still right:\n${list(mine.map((t) => `[${t.area}] ${t.id}: steps ${t.steps.filter((x) => x.reach === "lines").map((x) => x.n).join(", ")}`), 60)}`);
        }
        const spot = (await readSpot(root)).last;
        if (spot) out.push(`\nLast spot check: ${spot.right} of ${spot.of} steps correct (${spot.at.slice(0, 10)}).`);
        if (s.warnings.length) out.push(`\nWarnings:\n${list(s.warnings, 20)}`);
        return text(out.join("\n"));
      }),
  );

  const SECTIONS = ["project", "actors", "containers", "domains", "modules", "edges", "traces", "processes", "inventory"] as const;
  server.registerTool(
    "get_map",
    {
      title: "Get the map",
      description:
        "Read the map, or one section of it. Without a section, returns everything except the inventory (use section 'inventory' or get_status for that). Use ids to read specific items.",
      inputSchema: {
        project_dir: projectDirArg,
        section: z.enum(SECTIONS).optional(),
        ids: z.array(z.string()).max(200).optional().describe("Only these ids (for inventory: entry names)."),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ project_dir, section, ids }) =>
      guarded(async () => {
        const root = await resolveProjectRoot(project_dir);
        const current = await readMap(root);
        if (current.status === "missing") return text(`No map yet for ${root}.\n\n${MAPPING_GUIDE}`);
        if (current.status === "invalid") return text(`The map at ${current.file} is invalid:\n${list(current.errors)}`, true);
        const map = current.map;
        const pick = (items: Array<{ id?: string; name?: string }>) =>
          ids ? items.filter((x) => ids.includes(x.id ?? "") || ids.some((i) => i.toLowerCase() === (x.name ?? "").toLowerCase())) : items;
        let body: unknown;
        if (!section) {
          const { inventory, ...rest } = map;
          body = { ...rest, inventory: `${inventory.length} entries (section 'inventory')` };
        } else if (section === "project") body = map.project;
        else body = pick(map[section] as Array<{ id?: string; name?: string }>);
        return text(`${describeMap(map)} (saved ${current.modifiedAt})\n\n${JSON.stringify(body, null, 2)}`);
      }),
  );

  // --- write ---------------------------------------------------------------

  server.registerTool(
    "save_architecture",
    {
      title: "Save architecture",
      description:
        "Add or update actors, containers, domains, modules and explicit edges (any subset; merged by id, edges by from+to+kind). Creates the map on first use. More than 20 domains is rejected unless force: true with a reason.",
      inputSchema: {
        project_dir: projectDirArg,
        project: z
          .object({ name: z.string().trim().min(1).max(80), description: z.string().trim().max(400).optional(), repoUrl: z.string().url().max(300).optional(), ignore: z.array(z.string().trim().min(1).max(200)).max(100).optional().describe("Patterns of files that never matter for 'impact', e.g. 'scripts/**'. Only when the user asks.") })
          .optional()
          .describe("Project name and one-line description (set on the first call)."),
        actors: z.array(actorSchema).max(50).optional(),
        containers: z.array(containerSchema).max(30).optional(),
        domains: z.array(domainSchema).max(40).optional(),
        modules: z.array(moduleSchema).max(150).optional(),
        edges: z.array(edgeSchema).max(200).optional().describe("Only for links no trace shows, e.g. API -> telemetry."),
        force: z.boolean().optional(),
        reason: z.string().max(300).optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ project_dir, project, ...input }) =>
      guarded(() => write(project_dir, (map) => saveArchitecture(map, input), { allowNew: true, ...(project ? { project } : {}) })),
  );

  server.registerTool(
    "save_inventory",
    {
      title: "Save inventory",
      description:
        "Add or update entry points (pages, endpoints, tasks, schedules, webhooks, consumers, commands, signals), one area at a time. Matched by kind + name; keeps coverage and ignore marks. replace_area removes that area's entries not in this request.",
      inputSchema: {
        project_dir: projectDirArg,
        entries: z.array(inventoryEntrySchema).min(1).max(500),
        replace_area: z.string().optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ project_dir, entries, replace_area }) =>
      guarded(() => write(project_dir, (map) => saveInventory(map, entries, replace_area))),
  );

  server.registerTool(
    "save_trace",
    {
      title: "Save a technical trace",
      description:
        "Add or replace one trace: hop-by-hop steps between actors, containers and modules, from its entry point to the final effect. `entry` and `covers` name inventory entries (by name, or { kind, name } when a name is ambiguous); they mark those entries covered. Rejected until the architecture has at least 1 actor, 2 containers and 1 domain.",
      inputSchema: {
        project_dir: projectDirArg,
        trace: traceSchema.omit({ entry: true, covers: true }).extend({
          entry: entryArg.describe("The inventory entry that starts it."),
          covers: z.array(entryArg).max(100).optional().describe("Other inventory entries it covers."),
        }),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ project_dir, trace }) => guarded(() => write(project_dir, (map) => saveTrace(map, trace), { mark: [trace.id], warn: async (root, map) => (await emptyLinks(root, map, trace.id)).map((e) => `${e.where}: ${e.ref} ${e.problem}; cite the line with the code${e.suggestion ? ` (is it ${e.suggestion}?)` : ""}`) })),
  );

  server.registerTool(
    "save_process",
    {
      title: "Save a business process",
      description:
        "Add or replace one business process: actor, trigger, outcome and a graph of nodes (start, step, decision, wait, end, failure) in plain business words, each step linked to the trace steps that implement it (implementedBy). The graph must be connected, with one start, an end, and labelled branches on decisions. Rejected until a trace exists in its area.",
      inputSchema: { project_dir: projectDirArg, process: processSchema },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ project_dir, process }) => guarded(() => write(project_dir, (map) => saveProcess(map, process))),
  );

  server.registerTool(
    "get_plain_todo",
    {
      title: "What still needs plain words",
      description:
        "Lists what has no text yet for readers who do not code, with the facts needed to write it: first the project and its parts, then one business area at a time. Write it with save_plain and call this again until nothing is left.",
      inputSchema: { project_dir: projectDirArg, area: z.string().optional().describe("Only this business area (domain id)."), limit: z.number().int().min(1).max(200).optional().describe("Most items in one answer. Default 60.") },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ project_dir, area, limit }) =>
      guarded(async () => {
        const { map } = await loaded(project_dir);
        const todo = plainTodo(map, area, limit ?? 60);
        const c = plainCoverage(map);
        if (!todo.left) return text(`Everything has plain words (${c.percent}%).`);
        if (!Object.keys(todo.work).length) return text(`Nothing left in '${area}'. Left elsewhere: ${todo.left}. Areas: ${todo.areas.map((a) => `${a.area} ${a.left}`).join(", ")}`);
        return text(`${c.percent}% written, ${todo.left} left. Areas: ${todo.areas.map((a) => `${a.area} ${a.left}`).join(", ")}\n\n${JSON.stringify(todo.work)}`);
      }),
  );

  const line = (max: number) => z.string().trim().min(1).max(max);
  server.registerTool(
    "save_plain",
    {
      title: "Save plain words",
      description:
        "Save text for readers who do not code; nothing else in the map changes. Short everyday sentences (up to 20 words): who does what, and what happens next. No code names, addresses or technology names (rejected), no jargon such as endpoint, payload, webhook, queue, cache, token (warned). Say only what the map or the code says; never invent a reason. importance: 1 core to the business, 2 normal, 3 upkeep.",
      inputSchema: {
        project_dir: projectDirArg,
        project: z.object({ plain: line(400).optional(), glossary: z.array(z.object({ word: line(40), meaning: line(200) })).max(60).optional() }).optional(),
        parts: z.array(z.object({ id: line(60), plainName: line(48).optional(), plain: line(240).optional() })).max(100).optional().describe("Containers and actors, by id."),
        domains: z.array(z.object({ id: line(60), plain: line(240) })).max(40).optional(),
        importance: z.array(z.object({ process: line(80), importance: z.number().int().min(1).max(3) })).max(200).optional(),
        nodes: z.array(z.object({ process: line(80), node: line(80), label: line(140).optional().describe("Only to replace a label that is hard to read."), detail: line(240).optional(), why: line(200).optional() })).max(200).optional().describe("Boxes of a journey."),
        steps: z.array(z.object({ trace: line(80), step: z.number().int().min(1), plain: line(240) })).max(200).optional().describe("Steps of a code path; step is 1-based."),
        entries: z.array(z.object({ kind: entryRefSchema.shape.kind, name: line(160), plain: line(240) })).max(200).optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ project_dir, ...input }) => guarded(() => write(project_dir, (map) => savePlain(map, input))),
  );

  server.registerTool(
    "ignore_entries",
    {
      title: "Ignore entry points",
      description:
        "Mark inventory entries that start no real business flow (health checks, debug routes, admin-only internals) as ignored, with a reason. Ignored entries count as covered.",
      inputSchema: {
        project_dir: projectDirArg,
        entries: z.array(entryArg).min(1).max(200),
        reason: z.string().trim().min(1).max(120),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ project_dir, entries, reason }) => guarded(() => write(project_dir, (map) => ignoreEntries(map, entries, reason))),
  );

  server.registerTool(
    "delete",
    {
      title: "Delete map items",
      description:
        "Remove items by id (edges: 'from>to:kind'; inventory: entry names). Refuses while something still references them; cascade: true also removes optional references (edges, links, coverage). Required references (a module's domain or container, trace steps, a process actor) must be re-pointed first.",
      inputSchema: {
        project_dir: projectDirArg,
        section: z.enum(DELETE_SECTIONS),
        ids: z.array(z.string().min(1)).min(1).max(200),
        cascade: z.boolean().optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    ({ project_dir, section, ids, cascade }) => guarded(() => write(project_dir, (map) => deleteItems(map, section, ids, cascade))),
  );

  server.registerTool(
    "check_refs",
    {
      title: "Check code references",
      description:
        "Verify that every code path and line in the map still exists, and that the code names in each trace step are still near the cited line. Returns the stale references with a suggested new line where one is found, and references that point at a blank line, a comment or a closing bracket.",
      inputSchema: {
        project_dir: projectDirArg,
        limit: z.number().int().min(1).max(500).optional().describe("Most stale references to list. Default 100."),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ project_dir, limit }) =>
      guarded(async () => {
        const root = await resolveProjectRoot(project_dir);
        const current = await readMap(root);
        if (current.status !== "ok") return text(current.status === "missing" ? "There is no map yet." : `The map is invalid:\n${list(current.errors)}`, true);
        const report = await checkRefs(root, current.map);
        if (!report.stale.length && !report.empty.length) return text(`All ${report.checked} code references are current.`);
        if (report.noSource) return text(`None of the ${report.checked} code references exist under ${root}. Is project_dir the root of the project's code? (Paths in the map are relative to it.)`, true);
        const show = (l: typeof report.stale) => list(l.slice(0, limit ?? 100).map((s) => `${s.where}: ${s.ref}: ${s.problem}${s.suggestion ? ` (try ${s.suggestion})` : ""}`), 500);
        const out: string[] = [];
        if (report.stale.length) out.push(`${report.stale.length} of ${report.checked} code references are stale:\n${show(report.stale)}\n\nCall refresh_links to move the ones with a certain new place. Fix the rest with save_trace / save_architecture / save_inventory.`);
        if (report.empty.length) out.push(`${report.empty.length} of ${report.checked} code references point at an empty line. They were never right, so nothing moves them: read the code near the line and save the right one.\n${show(report.empty)}`);
        return text(out.join("\n\n"));
      }),
  );

  server.registerTool(
    "impact",
    {
      title: "What does this change affect?",
      description:
        "From changed files to the business journeys, steps and rules they affect, most direct first. Default: uncommitted changes. Or since a revision (base), in one commit, for named files, or since the map was last checked (since_map). Changed files the map does not know are listed as unknown: check those yourself, never report them as 'no impact'. Call it before finishing a code change.",
      inputSchema: {
        project_dir: projectDirArg,
        files: z.array(z.string().min(1).max(300)).max(500).optional().describe("Paths relative to the project root."),
        base: z.string().max(200).optional().describe("Compare with where this branch left this revision, e.g. 'origin/main'."),
        commit: z.string().max(200).optional().describe("Only the changes in this commit."),
        since_map: z.boolean().optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ project_dir, files, base, commit, since_map }) =>
      guarded(async () => {
        const { root, map } = await loaded(project_dir);
        const c = since_map ? await changesSinceMap(root, map) : await changesFor(root, map, { files, base, commit });
        return text(c.tracked ? impactText(c.impact) : c.why!);
      }),
  );

  server.registerTool(
    "explain",
    {
      title: "Explain a topic, file or endpoint",
      description:
        "Look up a topic ('refunds'), a file ('apps/billing/views.py') or an entry point ('POST /api/checkout') in the map. Returns the business rules first, then where the code is, then what happens and how it can fail. The answer is short (about 1,500 tokens at most). Call it before reading code you do not know. Says 'unknown' when the map has nothing.",
      inputSchema: { project_dir: projectDirArg, query: z.string().trim().min(1).max(300) },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ project_dir, query }) =>
      guarded(async () => {
        const { map } = await loaded(project_dir);
        return text(explainText(map, explain(map, query)));
      }),
  );

  server.registerTool(
    "refresh_links",
    {
      title: "Repair outdated code links",
      description:
        "Move outdated code links to where the code is now, only when it is certain that the same code moved (the function was seen there before, or git shows where the line went). Everything else is listed for review, with a suggestion. dry_run: true shows the moves without saving.",
      inputSchema: { project_dir: projectDirArg, dry_run: z.boolean().optional() },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ project_dir, dry_run }) =>
      guarded(() => saving(project_dir, async () => {
        const { root, map, current } = await loaded(project_dir);
        const plan = await planRepair(root, map);
        const out = [`${dry_run ? "Can move" : "Moved"} ${plan.moves.length} link${plan.moves.length === 1 ? "" : "s"}; ${plan.review.length} need a look.`];
        if (plan.moves.length) out.push(list(plan.moves.map((m) => `${m.where}: ${m.from} -> ${m.to} (${m.why})`), 60));
        if (plan.review.length) out.push(`Need a look:\n${list(plan.review.map((s) => `${s.where}: ${s.ref}: ${s.problem}`), 60)}`);
        if (!dry_run && plan.moves.length) {
          const result = await writeMap(root, await stampSave(root, map, plan.map), generator(), current);
          if (!result.ok) return text(`Not saved:\n${list(result.errors)}`, true);
        }
        return text(out.join("\n\n"));
      })),
  );

  server.registerTool(
    "mark_checked",
    {
      title: "Mark code paths as checked",
      description:
        "Say that you re-read the code of these traces and they are still right, so they stop being listed for review. Only for traces whose code you actually read. save_trace does this by itself. Call it without traces at the end of a refresh: when nothing is left to review, the map counts as up to date, committed or not.",
      inputSchema: { project_dir: projectDirArg, traces: z.array(z.string()).max(500).optional() },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ project_dir, traces }) =>
      guarded(() => saving(project_dir, async () => {
        const { root, map, current } = await loaded(project_dir);
        const ids = traces ?? [];
        const missing = ids.filter((id) => !map.traces.some((t) => t.id === id));
        if (missing.length) return text(`Unknown trace: ${missing.join(", ")}`, true);
        const marked = await markChecked(root, map, ids);
        if (!marked.checked) return text("This project is not in git, so there is nothing to mark.");
        const done = await settle(root, marked);
        const result = await writeMap(root, done.map, generator(), current);
        if (!result.ok) return text(`Not saved:\n${list(result.errors)}`, true);
        return text(done.left.length ? `${done.left.length} still to review: ${done.left.slice(0, 40).join(", ")}` : "Nothing left to review. The map is up to date with the code.");
      })),
  );

  server.registerTool(
    "spot_check",
    {
      title: "Independent spot check",
      description:
        "Proof that the map is right. Call it without results: it picks 10 random steps and gives their code places. Read that code yourself and compare it with what each step says (action, plain sentence and line). Then call it again with one result per step; it returns the score to report. Best done by an agent that did not write the map. Answer honestly: a wrong step is something to fix, not to hide.",
      inputSchema: {
        project_dir: projectDirArg,
        area: z.string().optional().describe("Only pick from this business area."),
        results: z.array(z.object({ trace: z.string().max(80), step: z.number().int().min(1), correct: z.boolean(), note: z.string().trim().max(300).optional().describe("What is wrong.") })).max(20).optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    ({ project_dir, area, results }) =>
      guarded(async () => {
        const { root, map } = await loaded(project_dir);
        if (!results) {
          const picks = await startSpot(root, map, area);
          if (!picks.length) return text("There is no step that cites code to check yet.", true);
          return text(`Read the code of these ${picks.length} steps and compare:\n\n${picks.map((p, i) => `${i + 1}. trace ${p.trace}, step ${p.step}\n   says: ${p.label}: ${p.action}${p.plain ? `\n   in plain words: ${p.plain}` : ""}\n   code: ${p.code.join(", ")}`).join("\n")}\n\nThen call spot_check with a result for every step.`);
        }
        const r = await finishSpot(root, results);
        return text(`Spot check: ${r.right} of ${r.of} correct.${r.wrong.length ? `\nFix these with save_trace, then check again:\n${list(r.wrong.map((w) => `${w.trace} step ${w.step}${w.note ? `: ${w.note}` : ""}`))}` : ""}`);
      }),
  );

  server.registerTool(
    "setup",
    {
      title: "Let the agent use the map by itself",
      description:
        "Offer this at the end of mapping. what 'instructions' adds a short section to CLAUDE.md or AGENTS.md that tells agents to ask the map; what 'turn-note' shows one line after a turn that changed code, naming the journeys affected (Claude Code plugin only, no AI, this computer only). Without confirm nothing is written: it returns the exact text and file. Show both to the user, and call it with confirm: true only after the user said yes.",
      inputSchema: { project_dir: projectDirArg, what: z.enum(["instructions", "turn-note"]), confirm: z.boolean().optional() },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ project_dir, what, confirm }) =>
      guarded(async () => {
        const root = await resolveProjectRoot(project_dir);
        if (what === "turn-note") {
          if (await turnState(root)) return text("The note after each turn is already on.");
          if (!confirm) return text("Not turned on yet. It would show one line after a turn that changed code, such as 'This change affects 2 journeys: ...'. It runs on this computer, without AI, in under a second, and is silent when nothing is affected. Ask the user; on a yes call setup again with confirm: true.");
          await setTurnNote(root, true);
          return text("On. To turn it off: flow-diag setup --turn-note --off");
        }
        const plan = await planAgentText(root);
        if (plan.before === plan.after) return text(`${plan.file} is already set up.`);
        if (!confirm) return text(`Nothing is written yet. This would be ${plan.before ? "added to" : "written to the new file"} ${plan.file}:\n\n${AGENT_TEXT}\n\nShow the user this exact text and ask. On a yes call setup again with confirm: true.`);
        await writePlan(plan);
        return text(`Written to ${plan.file}.`);
      }),
  );

  server.registerTool(
    "export",
    {
      title: "Export diagrams",
      description:
        "Export the map for documents and pull requests. format 'mermaid' returns one diagram that renders on GitHub: view 'architecture' (level 0 context, 1 containers, 2 domains), 'trace' or 'process' with its id. format 'markdown' writes .flow-diag/export/ARCHITECTURE.md: an overview, the context and containers diagrams, then one section per domain with its modules, entry points, processes and traces. format 'checklist' returns a test checklist: one item for every way through a process (id), failures included, plus its rules.",
      inputSchema: {
        project_dir: projectDirArg,
        format: z.enum(["mermaid", "markdown", "checklist"]),
        view: z.enum(["architecture", "trace", "process"]).optional().describe("For mermaid. Default architecture."),
        id: z.string().optional().describe("Trace or process id (or a container id for architecture level 2)."),
        level: z.number().int().min(0).max(2).optional().describe("Architecture level for mermaid. Default 1."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ project_dir, format, view, id, level }) =>
      guarded(async () => {
        const root = await resolveProjectRoot(project_dir);
        const current = await readMap(root);
        if (current.status !== "ok") return text(current.status === "missing" ? "There is no map yet." : `The map is invalid:
${list(current.errors)}`, true);
        if (format === "checklist") {
          const md = mapChecklist(current.map, id);
          return text(md.length > 60_000 ? `${md.slice(0, 60_000)}\n\n(Cut here. Give a process id for one checklist.)` : md);
        }
        if (format === "markdown") {
          const out = await writeMarkdownExport(root, current.map);
          return text(`Wrote ${out.file} (${Math.round(out.bytes / 1024)} KB). Its diagrams are Mermaid and render on GitHub; regenerate it after the map changes.`);
        }
        try {
          return text(`\`\`\`mermaid
${mermaidFor(current.map, view ?? "architecture", id, level)}
\`\`\``);
        } catch (err) {
          return text((err as Error).message, true);
        }
      }),
  );

  server.registerTool(
    "open_map",
    {
      title: "Open the map in the browser",
      description:
        "Show the map in the flow-diag viewer, optionally at a view and item: view 'architecture' with a container/domain/module id, 'trace' with a trace id, or 'process' with a process id. Starts the local viewer if needed and reuses an open tab.",
      inputSchema: {
        project_dir: projectDirArg,
        view: z.enum(["architecture", "process", "trace"]).optional(),
        id: z.string().optional(),
        level: z.number().int().min(0).max(4).optional().describe("Architecture level: 0 context, 1 containers, 2 domains, 3 modules, 4 components."),
        open_browser: z.boolean().optional().describe("Open a browser tab if none is connected. Defaults to true."),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ project_dir, view, id, level, open_browser }) =>
      guarded(async () => {
        const root = await resolveProjectRoot(project_dir);
        const current = await readMap(root);
        if (current.status === "missing") return text("There is no map yet. Start with save_architecture.", true);
        const at = { ...(view ? { view } : {}), ...(id ? { id } : {}), ...(level !== undefined ? { level } : {}) };
        let port = resolvePort();
        const viewer = await ensureViewer(port);
        port = viewer.port;
        const focus = await sendFocus(port, { projectDir: root, ...at });
        const full = buildViewerLink(port, focus.projectId, at);
        const shouldOpen = open_browser !== false && focus.viewers === 0;
        if (shouldOpen) openBrowser(full);
        const where = shouldOpen ? "Opened it in the browser" : focus.viewers > 0 ? "The open viewer tab switched to it" : "Viewer is ready";
        const warn = current.status === "invalid" ? " Note: the map is currently invalid; the viewer shows the errors." : "";
        return text(`${where}: ${full}${viewer.started ? " (viewer started)" : ""}.${warn}`);
      }),
  );

  server.registerPrompt(
    "map_project",
    {
      title: "Map this project",
      description: "Build or continue the flow-diag map of this project (architecture, traces, business processes), then open it.",
      argsSchema: {
        focus: z.string().optional().describe("Optional area to concentrate on, e.g. 'billing'."),
      },
    },
    ({ focus }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Map this project with flow-diag${focus ? `. Only the area "${focus}": its inventory, traces and processes; leave other areas alone` : ", covering everything"}. Start with get_status.\n\n${MAPPING_GUIDE}`,
          },
        },
      ],
    }),
  );

  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.stderr.write(`${PRODUCT} ${VERSION} MCP server ready\n`);
}

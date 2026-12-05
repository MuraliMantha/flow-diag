import { promises as fs, readFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { migrationLosses } from "./shared/migrate.js";
import { validateMap as validateMapV1 } from "./shared/schema-v1.js";
import { mapPath, parseMap, readMap, registerProject, resolveProjectRoot, serialiseMap } from "./store.js";
import { PRODUCT, VERSION } from "./version.js";
import { buildViewerLink, openBrowser, probe, resolvePort, sendFocus, viewerUrl } from "./viewer.js";

const HELP = `${PRODUCT} ${VERSION}
See how your app works: architecture, business processes and code traces, linked.

Usage
  ${PRODUCT} [serve] [options]     Start the viewer and open it in the browser
  ${PRODUCT} mcp                   Run the MCP server on stdio (for Claude Code, Codex, Cursor...)
  ${PRODUCT} validate [file]       Check a map file (default: ./.flow-diag/map.json)
  ${PRODUCT} migrate [file]        Upgrade a map file to the current format (keeps a .v1.json backup)
  ${PRODUCT} diff <old> <new>      What changed between two map files
  ${PRODUCT} diff --git [rev]      What changed since a commit (default HEAD) in ./.flow-diag/map.json
  ${PRODUCT} export [file]         Write .flow-diag/export/ARCHITECTURE.md (Mermaid diagrams)
  ${PRODUCT} export --format mermaid [--view architecture|trace|process] [--id <id>] [--level 0-2]
                                   Print one Mermaid diagram

Options (serve)
  --port <n>        Port to listen on (default 4319, or FLOW_DIAG_PORT)
  --project <dir>   Project to show (default: current directory, if it has a map)
  --no-open         Do not open a browser
  --quiet           Only print errors

  -h, --help        Show this help
  -v, --version     Show the version
`;

function fail(message: string, code = 1): never {
  process.stderr.write(`${PRODUCT}: ${message}\n`);
  process.exit(code);
}

async function serve(argv: string[]): Promise<void> {
  const { values } = parseArgs({
    args: argv,
    options: {
      port: { type: "string" },
      project: { type: "string" },
      "no-open": { type: "boolean", default: false },
      quiet: { type: "boolean", default: false },
      "ui-dev": { type: "boolean", default: false },
    },
    strict: true,
  });
  const port = resolvePort(values.port);
  const say = values.quiet ? () => {} : (m: string) => process.stdout.write(`${m}\n`);

  // Register the project we were started in, if it has a map.
  let projectId: string | undefined;
  const projectDir = values.project ? path.resolve(values.project) : process.cwd();
  const current = await readMap(projectDir).catch(() => null);
  if (current && current.status !== "missing") {
    const root = await resolveProjectRoot(projectDir);
    projectId = (await registerProject(root, current.status === "ok" ? current.map.project.name : undefined)).id;
  } else if (values.project) {
    fail(`no map at ${mapPath(projectDir)}. Ask your agent to create one (see README).`);
  }

  const existing = await probe(port);
  if (existing.state === "taken") fail(`port ${port} is in use by another program. Use --port.`);
  if (existing.state === "running") {
    // Reuse the running viewer instead of failing.
    const link = projectId
      ? buildViewerLink(port, (await sendFocus(port, { projectDir })).projectId)
      : viewerUrl(port);
    say(`${PRODUCT} is already running: ${link}`);
    if (!values["no-open"]) openBrowser(link);
    return;
  }

  const { startServer } = await import("./server.js");
  const server = await startServer({
    port,
    uiDir: values["ui-dev"] ? null : undefined,
    log: (m) => process.stderr.write(`${m}\n`),
  });
  const link = projectId ? buildViewerLink(server.port, projectId) : server.url;
  say(`${PRODUCT} ${VERSION} is running at ${link}\nPress Ctrl+C to stop.`);
  if (!values["no-open"]) openBrowser(link);

  const shutdown = () => {
    server.close().finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

async function validate(argv: string[]): Promise<void> {
  const { positionals } = parseArgs({ args: argv, allowPositionals: true, strict: true });
  const file = path.resolve(positionals[0] ?? mapPath(process.cwd()));
  let json: unknown;
  try {
    json = JSON.parse((await fs.readFile(file, "utf8")).replace(/^﻿/, ""));
  } catch (err) {
    fail(`cannot read ${file}: ${(err as Error).message}`);
  }
  const result = parseMap(json);
  if (!result.ok) {
    process.stderr.write(`${file} is invalid:\n${result.errors.map((e) => `  - ${e}`).join("\n")}\n`);
    process.exit(1);
  }
  const m = result.map;
  process.stdout.write(
    `${file} is valid: ${m.containers.length} containers, ${m.domains.length} domains, ${m.modules.length} modules, ${m.traces.length} traces, ${m.processes.length} processes, ${m.inventory.length} entry points.\n`,
  );
  if (result.migrated) {
    process.stdout.write(
      `It is in format v1. Run '${PRODUCT} migrate' to upgrade the file. After upgrading:\n${result.migrated.todo.map((t) => `  - ${t}`).join("\n")}\n`,
    );
  }
}

async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse((await fs.readFile(file, "utf8")).replace(/^﻿/, ""));
  } catch (err) {
    fail(`cannot read ${file}: ${(err as Error).message}`);
  }
}

async function migrate(argv: string[]): Promise<void> {
  const { positionals } = parseArgs({ args: argv, allowPositionals: true, strict: true });
  const file = path.resolve(positionals[0] ?? mapPath(process.cwd()));
  const json = await readJson(file);
  const result = parseMap(json);
  if (!result.ok) fail(`${file} is invalid:\n${result.errors.map((e) => `  - ${e}`).join("\n")}`);
  if (!result.migrated) {
    process.stdout.write(`${file} is already in the current format.\n`);
    return;
  }
  // Refuse to touch the file if anything would be lost.
  const v1 = validateMapV1(json);
  const losses = v1.ok ? migrationLosses(v1.map, result.map) : ["the v1 map did not validate"];
  if (losses.length > 0) {
    fail(`migration would lose data, so the file was not changed:\n${losses.slice(0, 20).map((l) => `  - ${l}`).join("\n")}`);
  }
  const backup = `${file.replace(/\.json$/, "")}.v1.json`;
  await fs.copyFile(file, backup);
  await fs.writeFile(file, serialiseMap(result.map), "utf8");
  const r = result.migrated;
  process.stdout.write(
    `Upgraded ${file} to format v2 (backup: ${backup}): ${r.containers} containers, ${r.modules} modules, ${r.traces} traces; nothing lost.\nNext, run /flow-diag:map (or ask your agent to map the project). It will:\n${r.todo.map((t) => `  - ${t}`).join("\n")}\n`,
  );
}

async function diff(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, strict: true, options: { git: { type: "boolean" } } });
  const { diffMaps, formatDiff } = await import("./shared/diff.js");
  const { parseMapText, readGitMap } = await import("./export.js");
  const load = async (file: string) => parseMapText(await fs.readFile(path.resolve(file), "utf8").catch((err: Error) => fail(`cannot read ${file}: ${err.message}`)), file);
  let before;
  let after;
  if (values.git) {
    // Compare a committed map with the working copy: flow-diag diff --git [rev] [map.json]
    const rest = [...positionals];
    const rev = rest[0] && !rest[0].endsWith(".json") ? rest.shift()! : "HEAD";
    const file = path.resolve(rest[0] ?? mapPath(process.cwd()));
    const root = path.dirname(path.dirname(file));
    before = await readGitMap(root, rev).catch((err: Error) => fail(err.message));
    after = await load(file).catch((err: Error) => fail(err.message));
  } else {
    if (positionals.length !== 2) fail(`usage: ${PRODUCT} diff <old.json> <new.json>   or   ${PRODUCT} diff --git <rev> [map.json]`);
    before = await load(positionals[0]!).catch((err: Error) => fail(err.message));
    after = await load(positionals[1]!).catch((err: Error) => fail(err.message));
  }
  process.stdout.write(formatDiff(diffMaps(before, after)));
}

async function exportCmd(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    strict: true,
    options: { format: { type: "string", default: "markdown" }, view: { type: "string" }, id: { type: "string" }, level: { type: "string" } },
  });
  const file = path.resolve(positionals[0] ?? mapPath(process.cwd()));
  const { mermaidFor, parseMapText, writeMarkdownExport } = await import("./export.js");
  const map = (() => {
    try {
      return parseMapText(readFileSync(file, "utf8"), file);
    } catch (err) {
      return fail((err as Error).message);
    }
  })();
  if (values.format === "markdown") {
    const out = await writeMarkdownExport(path.dirname(path.dirname(file)), map);
    process.stdout.write(`Wrote ${out.file}
`);
    return;
  }
  if (values.format !== "mermaid") fail("--format must be markdown or mermaid");
  const view = (values.view ?? "architecture") as "architecture" | "trace" | "process";
  if (!["architecture", "trace", "process"].includes(view)) fail("--view must be architecture, trace or process");
  try {
    process.stdout.write(`${mermaidFor(map, view, values.id, values.level !== undefined ? Number(values.level) : undefined)}
`);
  } catch (err) {
    fail((err as Error).message);
  }
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const [first, ...rest] = argv;
  if (first === "-h" || first === "--help" || first === "help") {
    process.stdout.write(HELP);
    return;
  }
  if (first === "-v" || first === "--version") {
    process.stdout.write(`${VERSION}\n`);
    return;
  }
  if (first === "mcp") {
    const { runMcpServer } = await import("./mcp.js");
    await runMcpServer();
    return;
  }
  if (first === "validate") return validate(rest);
  if (first === "migrate") return migrate(rest);
  if (first === "diff") return diff(rest);
  if (first === "export") return exportCmd(rest);
  if (first === "serve") return serve(rest);
  if (first === undefined || first.startsWith("-")) return serve(argv);
  fail(`unknown command '${first}'. Run '${PRODUCT} --help'.`);
}

main().catch((err: unknown) => fail(err instanceof Error ? err.message : String(err)));

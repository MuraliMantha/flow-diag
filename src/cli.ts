import { promises as fs } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { validateMap } from "./shared/schema.js";
import { mapPath, readMap, registerProject, resolveProjectRoot } from "./store.js";
import { PRODUCT, VERSION } from "./version.js";
import { buildViewerLink, openBrowser, probe, resolvePort, sendFocus, viewerUrl } from "./viewer.js";

const HELP = `${PRODUCT} ${VERSION}
See how your app works: an interactive module map with request walkthroughs.

Usage
  ${PRODUCT} [serve] [options]     Start the viewer and open it in the browser
  ${PRODUCT} mcp                   Run the MCP server on stdio (for Claude Code, Codex, Cursor...)
  ${PRODUCT} validate [file]       Check a map file (default: ./.flow-diag/map.json)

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
  const result = validateMap(json);
  if (!result.ok) {
    process.stderr.write(`${file} is invalid:\n${result.errors.map((e) => `  - ${e}`).join("\n")}\n`);
    process.exit(1);
  }
  process.stdout.write(
    `${file} is valid: ${result.map.modules.length} modules, ${result.map.flows.length} flows.\n`,
  );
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
  if (first === "serve") return serve(rest);
  if (first === undefined || first.startsWith("-")) return serve(argv);
  fail(`unknown command '${first}'. Run '${PRODUCT} --help'.`);
}

main().catch((err: unknown) => fail(err instanceof Error ? err.message : String(err)));

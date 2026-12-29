import { promises as fs } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { migrationLosses } from "./shared/migrate.js";
import { validateMap as validateMapV1 } from "./shared/schema-v1.js";
import { isSplitIndex } from "./split.js";
import { mapPath, parseMap, readMap, readMapFile, storeAs, listBackups, registerProject, resolveProjectRoot, restoreBackup, serialiseMap, withMap, writeMap } from "./store.js";
import { PRODUCT, VERSION } from "./version.js";
import { buildViewerLink, findPort, openBrowser, probe, resolvePort, sendFocus, viewerUrl } from "./viewer.js";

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
  ${PRODUCT} export --format checklist [--id <journey>]
                                   Print a test checklist: every way through a journey

  ${PRODUCT} export --format json    Print the whole map as one file

For teams
  ${PRODUCT} split                 Store one file per journey and code path, so branches merge without conflicts
  ${PRODUCT} join                  Store the map as one file again
  ${PRODUCT} publish [--out <file>]   One web page to share: everyday words only, no code links. Nothing is uploaded

Keep the map true
  ${PRODUCT} refresh [--yes]       Repair links to code that moved (shows them first)
  ${PRODUCT} undo [--list] [--to <n>]   Put back an earlier version of the map
  ${PRODUCT} check [--ci]          Is the map valid, and do its links work? --ci fails when not
  ${PRODUCT} doctor                Check the set-up and say how to fix each problem
  ${PRODUCT} doctor --report       A problem report to copy: versions and counts only, no code and no names

Ask the map
  ${PRODUCT} impact [files...]     Which journeys your uncommitted changes affect
      --base <rev> | --commit <rev> | --since-map   Compare with something else
      --format text|markdown|json, --brief
  ${PRODUCT} explain <words>       A topic, file or endpoint: rules first, then the code
  ${PRODUCT} before <journey>      "Before you change this": rules, files and failure cases to paste into any agent

Set up (shows what it will write, then asks)
  ${PRODUCT} setup [--file CLAUDE.md|AGENTS.md] [--yes]   Tell your agent about the map
  ${PRODUCT} setup --git-hook [--yes]                     Show affected journeys after each commit
  ${PRODUCT} setup --turn-note [--off] [--yes]            Show them after each turn of Claude Code (plugin)

The commands above take --project <dir> (default: the current project).

Options (serve)
  --port <n>        Port to listen on (default 4319, or the next free one)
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
  let port = resolvePort(values.port);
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

  // A port named on the command line is used or refused; otherwise the next free one will do.
  if (!values.port) port = (await findPort(port).catch((e: Error) => fail(e.message))).port;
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
  const result = await readMapFile(file);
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
  if (isSplitIndex(json)) return say(`${file} is already in the current format.`);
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
  const { readGitMap } = await import("./export.js");
  const load = async (file: string) => {
    const r = await readMapFile(path.resolve(file));
    if (!r.ok) fail(`${file} is not a valid map:\n${r.errors.slice(0, 10).map((e) => `  - ${e}`).join("\n")}`);
    return r.map;
  };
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
  const { mermaidFor, writeMarkdownExport } = await import("./export.js");
  const got = await readMapFile(file);
  if (!got.ok) fail(got.errors.slice(0, 10).join("\n"));
  const { map } = got;
  if (values.format === "markdown") {
    const out = await writeMarkdownExport(path.dirname(path.dirname(file)), map);
    process.stdout.write(`Wrote ${out.file}
`);
    return;
  }
  if (values.format === "json") {
    process.stdout.write(serialiseMap(map));
    return;
  }
  if (values.format === "checklist") {
    const { mapChecklist } = await import("./shared/checklist.js");
    try {
      process.stdout.write(mapChecklist(map, values.id));
    } catch (err) {
      fail((err as Error).message);
    }
    return;
  }
  if (values.format !== "mermaid") fail("--format must be markdown, mermaid, checklist or json");
  const view = (values.view ?? "architecture") as "architecture" | "trace" | "process";
  if (!["architecture", "trace", "process"].includes(view)) fail("--view must be architecture, trace or process");
  try {
    process.stdout.write(`${mermaidFor(map, view, values.id, values.level !== undefined ? Number(values.level) : undefined)}
`);
  } catch (err) {
    fail((err as Error).message);
  }
}

/** --project, else the nearest folder above this one that has a map. */
async function projectRoot(dir?: string): Promise<string> {
  if (dir) return resolveProjectRoot(path.resolve(dir));
  if (process.env.FLOW_DIAG_PROJECT_DIR || process.env.CLAUDE_PROJECT_DIR) return resolveProjectRoot();
  for (let d = process.cwd(); ; d = path.dirname(d)) {
    if (await fs.stat(mapPath(d)).catch(() => null)) return d;
    if (path.dirname(d) === d) return process.cwd();
  }
}

/** The project's map, or a readable stop. */
async function openProject(dir?: string) {
  const root = await projectRoot(dir);
  const got = await readMap(root);
  if (got.status === "missing") fail(`no map at ${got.file}. Run /flow-diag:map in Claude Code, or ask your agent to map the project.`);
  if (got.status === "invalid") fail(`the map is invalid. Run '${PRODUCT} validate' for the list.`);
  return { root, map: got.map, modifiedAt: got.modifiedAt };
}

async function confirm(question: string, yes: boolean | undefined): Promise<boolean> {
  if (yes) return true;
  if (!process.stdin.isTTY) {
    process.stdout.write("Nothing was changed. Add --yes to do it.\n");
    return false;
  }
  const { createInterface } = await import("node:readline/promises");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`${question} [y/N] `);
  rl.close();
  const ok = /^y(es)?$/i.test(answer.trim());
  if (!ok) process.stdout.write("Nothing was changed.\n");
  return ok;
}

const say = (s: string): void => void process.stdout.write(`${s}\n`);

async function refresh(argv: string[]): Promise<void> {
  const { values } = parseArgs({ args: argv, strict: true, options: { project: { type: "string" }, yes: { type: "boolean" } } });
  const { root, map, modifiedAt } = await openProject(values.project);
  const { planRepair } = await import("./refs.js");
  const { changesSinceMap, stampSave } = await import("./changes.js");
  const { impactHeadline } = await import("./shared/impact.js");
  const plan = await planRepair(root, map);
  for (const m of plan.moves) say(`  ${m.where}\n    ${m.from}  ->  ${m.to}   (${m.why})`);
  if (plan.review.length) say(`\nNeed a look (${plan.review.length}), left as they are:\n${plan.review.slice(0, 40).map((s) => `  ${s.where}: ${s.ref}: ${s.problem}`).join("\n")}${plan.review.length > 40 ? `\n  ...and ${plan.review.length - 40} more` : ""}`);
  if (!plan.moves.length) say(plan.review.length ? "\nNo link can be moved with certainty." : "All links to the code work.");
  else if (await confirm(`\nMove ${plan.moves.length} link${plan.moves.length === 1 ? "" : "s"}?`, values.yes)) {
    const saved = await withMap(root, async () => {
      const now = await readMap(root);
      if (now.status !== "ok" || now.modifiedAt !== modifiedAt) return fail("the map was changed by someone else in the meantime. Run refresh again.");
      return writeMap(root, await stampSave(root, map, plan.map), `${PRODUCT} ${VERSION} refresh`, now);
    });
    if (!saved.ok) fail(`not saved:\n${saved.errors.join("\n")}`);
    say(`Moved ${plan.moves.length} link${plan.moves.length === 1 ? "" : "s"}. To go back: ${PRODUCT} undo`);
  }
  const c = await changesSinceMap(root, map);
  if (!c.tracked) say(c.why!);
  else if (c.impact.traces.some((t) => t.reach === "lines")) say(`\nCode changed since this map. ${impactHeadline(c.impact)}\nRun /flow-diag:refresh in Claude Code to have those re-read.`);
}

async function undo(argv: string[]): Promise<void> {
  const { values } = parseArgs({ args: argv, strict: true, options: { project: { type: "string" }, list: { type: "boolean" }, to: { type: "string", default: "1" }, yes: { type: "boolean" } } });
  const root = await projectRoot(values.project);
  const all = await listBackups(root);
  if (!all.length) fail("there is no earlier version of this map.");
  const when = (iso: string) => new Date(iso).toLocaleString();
  if (values.list) {
    say(all.map((b, i) => `  ${String(i + 1).padStart(2)}  replaced ${when(b.at)}`).join("\n"));
    say(`\nPut one back with '${PRODUCT} undo --to <number>'.`);
    return;
  }
  const pick = all[Number(values.to) - 1];
  if (!pick) fail(`--to must be a number from 1 to ${all.length}`);
  if (!(await confirm(`Put back the version that was replaced ${when(pick.at)}?`, values.yes))) return;
  await restoreBackup(root, pick);
  say(`Done. Run '${PRODUCT} undo' again to go back to the version you just left.`);
}

async function check(argv: string[]): Promise<void> {
  const { values } = parseArgs({ args: argv, strict: true, options: { project: { type: "string" }, ci: { type: "boolean" }, strict: { type: "boolean" } } });
  const { root, map } = await openProject(values.project);
  const { checkRefs } = await import("./refs.js");
  const { changesSinceMap } = await import("./changes.js");
  const { impactHeadline } = await import("./shared/impact.js");
  const [refs, c] = await Promise.all([checkRefs(root, map), changesSinceMap(root, map)]);
  say(`The map is valid. ${refs.stale.length ? `${refs.stale.length} of ${refs.checked} links to the code are out of date.` : refs.empty.length ? "No link to the code is out of date." : `All ${refs.checked} links to the code work.`}`);
  for (const s of refs.stale.slice(0, 20)) say(`  ${s.where}: ${s.ref}: ${s.problem}${s.suggestion ? ` (try ${s.suggestion})` : ""}`);
  if (refs.stale.length > 20) say(`  ...and ${refs.stale.length - 20} more`);
  if (refs.empty.length && !refs.noSource) {
    say(`${refs.empty.length} links point at an empty line, a comment or a bracket. Ask your agent to cite the right line:`);
    for (const s of refs.empty.slice(0, 20)) say(`  ${s.where}: ${s.ref}${s.suggestion ? ` (is it ${s.suggestion}?)` : ""}`);
    if (refs.empty.length > 20) say(`  ...and ${refs.empty.length - 20} more`);
  }
  const review = c.impact.traces.filter((t) => t.reach === "lines").length;
  const { health } = await import("./shared/health.js");
  const h = health(c, refs);
  say(`${h.text}. ${h.state === "review" ? impactHeadline(c.impact) : h.detail}`);
  if (refs.stale.length) say(`To fix: run '${PRODUCT} refresh'.`);
  if (values.ci && (refs.stale.length || (values.strict && (review || refs.empty.length)))) process.exit(1);
}

async function impact(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    strict: true,
    options: { project: { type: "string" }, base: { type: "string" }, commit: { type: "string" }, "since-map": { type: "boolean" }, format: { type: "string", default: "text" }, brief: { type: "boolean" } },
  });
  if (!["text", "markdown", "json"].includes(values.format)) fail("--format must be text, markdown or json");
  const { root, map } = await openProject(values.project);
  const { changesFor, changesSinceMap } = await import("./changes.js");
  const { impactHeadline, impactMarkdown, impactText } = await import("./shared/impact.js");
  // Paths are typed from where you are, not from the project root.
  const files = positionals.map((f) => path.resolve(f));
  const c = values["since-map"] ? await changesSinceMap(root, map) : await changesFor(root, map, { base: values.base, commit: values.commit, files }).catch((e: Error) => fail(e.message));
  if (!c.tracked) fail(c.why!);
  if (values.format === "json") say(JSON.stringify(c.impact, null, 2));
  else if (values.format === "markdown") process.stdout.write(impactMarkdown(c.impact));
  else if (values.brief) say(`${PRODUCT}: ${impactHeadline(c.impact)}`);
  else say(impactText(c.impact));
}

async function explainCmd(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, strict: true, options: { project: { type: "string" } } });
  if (!positionals.length) fail(`usage: ${PRODUCT} explain <topic, file or endpoint>`);
  const { map } = await openProject(values.project);
  const { explain, explainText } = await import("./shared/explain.js");
  say(explainText(map, explain(map, positionals.join(" "))));
}

async function before(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, strict: true, options: { project: { type: "string" } } });
  const q = positionals.join(" ").trim().toLowerCase();
  const { map } = await openProject(values.project);
  const hits = !q ? [] : map.processes.filter((p) => p.id === q || p.name.toLowerCase() === q);
  const near = hits.length || !q ? hits : map.processes.filter((p) => p.name.toLowerCase().includes(q));
  if (near.length !== 1) fail(`${near.length ? `${near.length} journeys match` : q ? `no journey '${q}'` : "name a journey"}. Pick one:\n${(near.length ? near : map.processes).slice(0, 30).map((p) => `  ${p.id}  ${p.name}`).join("\n")}`);
  const { changeBrief } = await import("./shared/explain.js");
  process.stdout.write(changeBrief(map, near[0]!));
}

async function turnNoteCmd(argv: string[]): Promise<void> {
  const { values } = parseArgs({ args: argv, strict: true, options: { project: { type: "string" } } });
  const { turnNote } = await import("./turn.js");
  const line = await turnNote(await projectRoot(values.project)).catch(() => null);
  // Claude Code shows this line to the user; it does not go to the model.
  if (line) process.stdout.write(JSON.stringify({ systemMessage: `${PRODUCT}: ${line}` }), () => process.exit(0));
  else process.exit(0);
}

async function storage(how: "split" | "one", argv: string[]): Promise<void> {
  const { values } = parseArgs({ args: argv, strict: true, options: { project: { type: "string" }, yes: { type: "boolean" } } });
  const { root } = await openProject(values.project);
  if (how === "split") say("Everyone who works on this map needs flow-diag 1.0.0-rc.4 or newer; older versions refuse to open it.");
  if (!(await confirm(how === "split" ? "Store the map as one file per journey and code path?" : "Store the map as one file again?", values.yes))) return;
  // Without a save date in the files, the commit the map was made from has to be written down.
  const { markChecked } = await import("./changes.js");
  const done = await storeAs(root, how, async (m) => (m.checked ? m : markChecked(root, m, []))).catch((e: Error) => fail(e.message));
  if (done === "already") return say(how === "split" ? "It is already stored that way." : "It is already one file.");
  say(how === "split" ? `Done. Commit the whole .flow-diag folder. To go back: ${PRODUCT} join` : "Done.");
}

async function publishCmd(argv: string[]): Promise<void> {
  const { values } = parseArgs({ args: argv, strict: true, options: { project: { type: "string" }, out: { type: "string" }, anyway: { type: "boolean" } } });
  const { root, map } = await openProject(values.project);
  const { publish } = await import("./publish.js");
  const r = await publish(root, map, { ...(values.out ? { out: path.resolve(values.out) } : {}), anyway: !!values.anyway });
  if (r.findings.length) {
    say(`Before you share this, look at (${r.findings.length}):`);
    for (const f of r.findings.slice(0, 40)) say(`  ${f.where}: ${f.what}: ${f.shown}`);
    if (r.findings.length > 40) say(`  ...and ${r.findings.length - 40} more`);
  }
  if (!r.file) fail(r.findings.some((f) => f.secret) ? "not written: it looks like a password or key is in the text. Ask your agent to take it out of the map, and change that key." : "not written. Have your agent reword these in the map, or add --anyway if they may be public.");
  say(`${r.findings.length ? "" : "No keys, internal addresses or personal data found.\n"}Wrote ${r.file} (${Math.round(r.bytes! / 1024)} KB). It holds everyday words only: no code, files or links to code.\nNothing was uploaded: send the file, or put it on any web server. ${r.plain}% of the text is written in plain words${r.plain < 100 ? "; the rest is a general sentence" : ""}.`);
}

async function doctorCmd(argv: string[]): Promise<void> {
  const { values } = parseArgs({ args: argv, strict: true, options: { project: { type: "string" }, report: { type: "boolean" } } });
  const { doctor, problemReport } = await import("./doctor.js");
  if (values.report) return say(await problemReport(await projectRoot(values.project)));
  const checks = await doctor(await projectRoot(values.project), resolvePort());
  for (const c of checks) say(`${{ ok: "  ok ", warn: "  !  ", bad: "  X  " }[c.state]} ${c.text}${c.fix ? `\n        To fix: ${c.fix}` : ""}`);
  if (checks.some((c) => c.state === "bad")) process.exit(1);
}

async function setup(argv: string[]): Promise<void> {
  const { values } = parseArgs({ args: argv, strict: true, options: { project: { type: "string" }, file: { type: "string" }, "git-hook": { type: "boolean" }, "turn-note": { type: "boolean" }, off: { type: "boolean" }, yes: { type: "boolean" } } });
  const { AGENT_TEXT, planAgentText, planHook, writePlan } = await import("./setup.js");
  const root = await projectRoot(values.project);
  if (values["turn-note"]) {
    const { setTurnNote, turnState } = await import("./turn.js");
    const on = !!(await turnState(root));
    if (values.off || on) {
      if (values.off) await setTurnNote(root, false);
      say(values.off ? "The note after each turn is off." : `The note after each turn is already on. To turn it off: ${PRODUCT} setup --turn-note --off`);
      return;
    }
    say("After a turn that changed code, the Claude Code plugin will show one line with the journeys affected.\nIt uses no AI, runs on this computer only, and says nothing when nothing is affected.\n");
    if (!(await confirm("Turn it on for this project?", values.yes))) return;
    await setTurnNote(root, true);
    say("Done.");
    return;
  }
  const hook = values["git-hook"];
  const plan = await (hook ? planHook(root) : planAgentText(root, values.file)).catch((e: Error) => fail(e.message));
  if (plan.before === plan.after) {
    say(`${plan.file} is already set up.`);
    return;
  }
  say(`This will be ${plan.before ? "added to" : "written to the new file"} ${plan.file}:\n\n${hook ? plan.after : AGENT_TEXT}\n`);
  if (!(await confirm("Write it?", values.yes))) return;
  await writePlan(plan, hook);
  say(`Done. ${hook ? "To undo, delete that file." : "To undo, remove that section."}`);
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
  if (first === "refresh") return refresh(rest);
  if (first === "undo") return undo(rest);
  if (first === "check") return check(rest);
  if (first === "impact") return impact(rest);
  if (first === "explain") return explainCmd(rest);
  if (first === "split") return storage("split", rest);
  if (first === "join") return storage("one", rest);
  if (first === "publish") return publishCmd(rest);
  if (first === "before") return before(rest);
  if (first === "turn-note") return turnNoteCmd(rest);
  if (first === "doctor") return doctorCmd(rest);
  if (first === "setup") return setup(rest);
  if (first === "serve") return serve(rest);
  if (first === undefined || first.startsWith("-")) return serve(argv);
  fail(`unknown command '${first}'. Run '${PRODUCT} --help'.`);
}

main().catch((err: unknown) => fail(err instanceof Error ? err.message : String(err)));

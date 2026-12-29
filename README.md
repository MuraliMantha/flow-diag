# flow-diag

See how your app actually works. flow-diag maps a project in three linked views:

- **Architecture**: who uses the system, what is deployed (frontends, APIs, workers, schedulers, databases, third-party services), the business domains, and the modules inside them.
- **Technical traces**: every request, job, webhook and consumer, hop by hop between those boxes, with the real function at each step and links to the code lines.
- **Business processes**: what happens in plain words, with actor lanes, decisions and failure paths, each step linked to the trace steps that implement it.

Your AI coding agent (Claude Code, Codex, Cursor or any MCP client) reads the code and writes the map. flow-diag validates it, draws it in your browser, keeps it live as the agent updates it, and stores it in your repo as `.flow-diag/map.json` so the whole team can open it.

- **Complete coverage**: the agent inventories every page, endpoint, background job, schedule, webhook, consumer, command and signal, then traces until each one is covered. Coverage is shown per area, and a stopped run resumes where it left off.
- **Accurate by construction**: every write is validated and rejected whole if anything is wrong, with the field and the nearest valid id. Steps are marked `verified` (the agent read the code) or `likely`, and `check_refs` finds code references that went stale.
- **Live**: the open tab updates the moment the agent saves, and jumps to whatever the agent asks it to show.
- **Local and private**: the viewer listens on `127.0.0.1` only, makes no network calls and never sends your code anywhere. The only thing that reads your code is the agent you already use.

## Quick start

Requirements: Node.js 20 or newer.

### Claude Code

```text
/plugin marketplace add MuraliMantha/flow-diag
/plugin install flow-diag@flow-diag
```

Restart Claude Code, then in any project:

```text
/flow-diag:map                 map the whole project (run again to resume)
/flow-diag:map billing         map or refresh one area
/flow-diag:open checkout       open the map at a process or trace
/flow-diag:refresh             after code changes: re-read only what changed
/flow-diag:simplify            write the map in plain words, for readers who do not code
/flow-diag:impact              which journeys and rules does my change affect?
```

You can also just ask: "show me how the checkout flow works".

### Codex, Cursor, VS Code and other MCP clients

Register the MCP server with your client. The command is `npx -y flow-diag mcp`; see [docs/clients.md](docs/clients.md) for the exact config for each client. Then ask your agent: "map this project with flow-diag", or use the `map_project` prompt.

### Just the viewer

To open a map someone committed to a repo, no AI needed:

```bash
npx flow-diag            # run inside the project folder
```

## How it works

```text
your agent ──MCP──► flow-diag mcp ──writes──► <project>/.flow-diag/map.json
                          │                              │
                          └──starts/focuses──► viewer (127.0.0.1:4319) ◄── browser
```

1. The MCP server gives the agent nineteen tools and a `map_project` prompt that walk it through eight phases (context, containers, domains, modules, inventory, traces, processes, check):
   - `get_status` says which phase is incomplete, the coverage per area and what to do next, so every run resumes instead of starting over.
   - `save_architecture` saves actors, containers, domains, modules and edges, merged by id.
   - `save_inventory` records every entry point, one area at a time; `ignore_entries` marks health checks and debug routes.
   - `save_trace` saves one technical trace and the inventory entries it covers; `save_process` saves one business process.
   - `get_map` reads the map or one section; `delete` removes items and refuses while something still uses them; `check_refs` finds stale code references; `open_map` shows the map; `export` returns a Mermaid diagram or writes `.flow-diag/export/ARCHITECTURE.md`.
   - `refresh_links` moves links whose code moved; `impact` says what a change affects, or what changed since the map; `mark_checked` records code paths that are still right; `explain` answers "what is this?" from the map, rules first.
   - `get_plain_todo` and `save_plain` write the plain words; `spot_check` has 10 random steps read again and scored; `setup` offers to add instructions for your agent, and writes them only after your yes.
2. The tools enforce the order: a trace needs the architecture first, a process needs a trace in its area. Every write is validated (ids exist, steps join real boxes, process graphs are well formed, no code names in business labels) and written atomically; an unchanged save leaves the file untouched.
3. `open_map` starts the viewer if it is not running (it keeps running after the agent session ends), focuses the open tab on the requested trace or box, or opens a new tab if none is connected.
4. One viewer serves all your projects; switch between them in the top bar.

The map format is documented in [docs/map-format.md](docs/map-format.md). Maps written by 0.x are upgraded automatically. Commit `.flow-diag/map.json` so teammates can explore the architecture without running an agent.

> `1.0.0-rc.4` is the fourth release candidate for 1.0: impact that gives the answer first, simpler pictures, a spot check with a score, maps that merge in git, and a page you can share.

## CLI

```text
flow-diag [serve] [--port 4319] [--project <dir>] [--no-open]   start the viewer
flow-diag mcp                                                   MCP server on stdio
flow-diag validate [file]                                       check a map file
flow-diag migrate [file]                                        upgrade a 0.x map file to format v2
flow-diag diff <old.json> <new.json>                            what changed between two maps
flow-diag diff --git [rev] [map.json]                           what changed since a commit (default HEAD)
flow-diag export [file]                                         write .flow-diag/export/ARCHITECTURE.md
flow-diag export --format mermaid --view trace --id <id>        print one Mermaid diagram
flow-diag export --format checklist [--id <journey>]            print a test checklist
flow-diag impact [files...] [--base <rev> | --commit <rev>]     what a change affects (default: uncommitted changes)
flow-diag explain <topic, file or endpoint>                     journeys, rules and code behind it
flow-diag refresh [--yes]                                       repair links whose code moved (preview without --yes)
flow-diag check [--ci] [--strict]                               is the map valid and up to date?
flow-diag before <journey>                                      rules, files and failure cases, to paste into any agent
flow-diag doctor [--report]                                     find common problems; or a report without code or names
flow-diag setup [--git-hook | --turn-note] [--yes]              tell your agent about the map; optional notes
flow-diag undo                                                  put back the version before the last save
flow-diag split | join                                          one file per journey and code path, or one file again
flow-diag publish [--out <file>]                                one web page to share, in everyday words
flow-diag export --format json                                  print the whole map as one file
```

| Environment variable | Purpose |
| --- | --- |
| `FLOW_DIAG_PORT` | Viewer port (default `4319`). |
| `FLOW_DIAG_PROJECT_DIR` | Project root for the MCP server when the client does not start it in the project. |
| `FLOW_DIAG_HOME` | Where the list of known projects is kept (default `~/.flow-diag`). |

## Keeping the map true

Nothing runs by itself unless you ask for it.

- **After code changes**, run `/flow-diag:refresh`. It moves links whose code moved, then re-reads only the code paths whose code changed.
- **Before you finish a change**, run `flow-diag impact` or `/flow-diag:impact`. "Affected" means the function behind a step changed. "Possibly affected" means the same file or module changed. Changed files the map does not know are always listed.
- **In your agent**: `flow-diag setup` shows a short note for CLAUDE.md or AGENTS.md; `--yes` adds it.
- **After each turn** (Claude Code plugin, off by default): `flow-diag setup --turn-note` shows one line with the journeys affected. It uses no AI and is silent when nothing is affected.
- **Undo**: `flow-diag undo` puts back the version before the last save. The last 20 are kept on your computer, not in git.
- **In CI**: `npx flow-diag@next check --ci` fails on an invalid map or outdated links.

To comment on every pull request with the journeys it affects:

```yaml
name: Impact
on: pull_request
permissions:
  contents: read
  pull-requests: write
jobs:
  impact:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: MuraliMantha/flow-diag@main
```

It runs in your own CI and needs a committed `.flow-diag/map.json`. Pull requests from forks may not comment, so there the result is in the job summary.

## Sharing the map

**In a team.** `flow-diag split` stores one file per journey and code path. Two branches that change different things then merge by themselves, and a review shows only what changed. If two branches change the same journey, git asks you to choose, as with code. `flow-diag join` makes one file again. Commit the whole `.flow-diag` folder; what is personal (`local/`) stays out of git by itself. Everyone needs `1.0.0-rc.4` or newer.

**Outside the team.** `flow-diag publish` makes one web page with the Simple view: no code, no file names, no links to code. It first looks for keys, internal addresses and personal data. With a key in the text it writes nothing; anything else you can allow with `--anyway`. Read the page before you send it: no check finds everything. Nothing is uploaded.

## Privacy

Everything runs on your computer. The viewer answers only to your own browser (`127.0.0.1`), so nobody else on your network can open it, and it makes no network calls. The only thing that reads your code is the agent you already use.

## The viewer

**Home** says what the app does in plain words: the journeys to read first (one per business area; those a person starts come first, then those that cover the most entry points), what the app is built from, its business areas, and anything worth a look, such as changes since the last commit. It is built from the saved map only. The first visit offers a four-step tour; `?` brings it back, with the list of keys and words.

**Architecture** opens at "What runs", in rows from top to bottom: people, apps, services, background workers, data, outside services. Lines run between the boxes, never through them.

| Level | Shows |
| --- | --- |
| Big picture (context) | People, the system as one box, outside services |
| What runs (containers) | Everything deployed or running |
| Business areas (domains) | One card per area; click one to see its connections |
| Code modules (modules) | The modules of one area, with everything they talk to |

Double-click a box with › to open it; the breadcrumb or `Backspace` goes back up. Lines are merged per pair and kind ("queue · 23") and are thicker when more code paths use them. Selecting a box fades everything it does not talk to; the details panel lists its connections, journeys, code paths and entry points. Every screen has its own URL.

**Journeys** (business processes) read from top to bottom, with one column per person plus System. Labels are never cut. Other ways through start folded ("+2 other ways, 1 can fail"); open one, or all with **Every way**. A clicked box shows a small card with the code and parts behind it. Decisions are six-sided boxes with labelled branches. Click a step and "How it works" leads to the code behind it. Play walks the normal path; pick a branch at a decision to play that one instead. **Before you change this** copies the rules, files and failure cases of the journey for your agent.

**Simple and Technical.** The viewer opens in **Simple**: what the app is, who uses it, what each of them can do, every journey as a numbered list beside its picture, and the parts of the app as about eight boxes. No code names, addresses or technology names. **Technical** (top right) shows everything described below. The choice is remembered and keeps your place. Text for the Simple view is written by your agent with `/flow-diag:simplify`; until then simple standard sentences are shown.

**Code paths** (technical traces) shows how a journey works in the code: one column per person, running part or module, and one arrow per step. Requests are solid, work handed over for later is dashed, `likely` steps are dotted with a badge, answers come back as dashed return arrows, and `condition` steps sit in an "only when" frame. The details panel shows the action, code links that open in VS Code, the matching step in the journey, and where it runs. **Show** next to a code link shows those lines: only lines the map points at, inside the project, never `.env` or key files.

**Starting points** (inventory) lists every page, endpoint, job and webhook by business area, in a plain sentence where one is written, with its module, code paths and status (explained, not explained, ignored, outdated link), sortable and filterable, with coverage per area on top.

**Panels**: both side panels fold to a thin rail (`[` and `]`) and can be resized; the choice is remembered per view. Below 1400 pixels the details open over the diagram when you select something. `F` shows only the diagram.

**Search** (`/`) looks through journeys, code paths, endpoint paths, task names, modules, file paths and step labels at once; Enter jumps to the result.

**Export** (on every view): copy the view as Mermaid (renders on GitHub as is), download it as SVG, PNG or a `.mmd` file, a test checklist, or download the whole map as `ARCHITECTURE.md`. In Claude Code, `/flow-diag:export` does the same from the chat.

**Outdated links**: the viewer re-checks every code reference against the files on disk; when a file moved or a line no longer exists, the status at the top right says so and leads to the list. **Repair links** shows where each one moved and saves after you confirm. (When none of the files exist, as with the bundled example, the map is being read without its code and nothing is flagged.)

**Compare** (architecture view): compare the map with the last commit or with any map file. New boxes are marked new, changed ones changed, and removed ones stay as grey ghosts; "Details" lists every added, removed and changed item. `flow-diag diff --git` prints the same list for a pull request description.

**When a map is broken**, the viewer lists the problems grouped by the item they are about ("Container 'api'", "Trace 'checkout'") instead of drawing a half-correct picture. **Copy for agent** puts the file path, every error and the fix instructions on the clipboard, ready to paste into Claude Code, Codex or Cursor; the page redraws as soon as the fixed map is saved.

**Theme**: the button at the top right switches between the system setting, light and dark. Text meets WCAG AA contrast in both themes, and every view works from the keyboard.

The views link up: a box or line lists the journeys and code paths that use it, a journey step opens its code, `P` on a code step opens the journey step, and `A` draws the code path on the architecture picture with numbered steps.

| Key | Action |
| --- | --- |
| `?` | Help: keys, words, tour |
| `[` `]` | Show or hide the list, the details |
| `F` | Only the diagram, and back |
| `+` `-` `0` | Zoom in, zoom out, whole picture |
| `Esc` | Close the details, clear the selection |
| `/` | Search the whole map |
| `Backspace` | Up one level (architecture) |
| `←` `→` `Space` | Previous / next step, play / pause (journeys and code) |
| `A` | Show the code path on the architecture picture (in code) |
| `P` | Open the journey this step belongs to (in code) |

Drag to pan, `Ctrl` + scroll to zoom.

## Development

```bash
npm install
npm run dev:server    # API on 127.0.0.1:4319 (tsx watch)
npm run dev:ui        # UI with hot reload on http://localhost:5319
npm run check         # typecheck, tests, build
npm run test:browser  # browser tests on a large made-up map (after npm run build; uses your installed Chrome)
npm run build:plugin  # rebuild and copy the runtime into plugin/flow-diag
```

Try it with the example: `node dist/cli.js --project examples/shop`.

The plugin in `plugin/flow-diag` runs a prebuilt, dependency-free bundle from `plugin/flow-diag/runtime/`, so installing it needs no `npm install`. Run `npm run build:plugin` and commit the result whenever the source changes.

## License

MIT

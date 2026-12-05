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

1. The MCP server gives the agent eleven tools and a `map_project` prompt that walk it through eight phases (context, containers, domains, modules, inventory, traces, processes, check):
   - `get_status` says which phase is incomplete, the coverage per area and what to do next, so every run resumes instead of starting over.
   - `save_architecture` saves actors, containers, domains, modules and edges, merged by id.
   - `save_inventory` records every entry point, one area at a time; `ignore_entries` marks health checks and debug routes.
   - `save_trace` saves one technical trace and the inventory entries it covers; `save_process` saves one business process.
   - `get_map` reads the map or one section; `delete` removes items and refuses while something still uses them; `check_refs` finds stale code references; `open_map` shows the map; `export` returns a Mermaid diagram or writes `.flow-diag/export/ARCHITECTURE.md`.
2. The tools enforce the order: a trace needs the architecture first, a process needs a trace in its area. Every write is validated (ids exist, steps join real boxes, process graphs are well formed, no code names in business labels) and written atomically; an unchanged save leaves the file untouched.
3. `open_map` starts the viewer if it is not running (it keeps running after the agent session ends), focuses the open tab on the requested trace or box, or opens a new tab if none is connected.
4. One viewer serves all your projects; switch between them in the top bar.

The map format is documented in [docs/map-format.md](docs/map-format.md). Maps written by 0.x are upgraded automatically. Commit `.flow-diag/map.json` so teammates can explore the architecture without running an agent.

> `1.0.0-rc.1` is the release candidate for 1.0: the three linked views, global search, the inventory tab, export (Mermaid, SVG, PNG, Markdown), the stale-reference badge, map diff, light and dark themes, and readable error screens.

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
```

| Environment variable | Purpose |
| --- | --- |
| `FLOW_DIAG_PORT` | Viewer port (default `4319`). |
| `FLOW_DIAG_PROJECT_DIR` | Project root for the MCP server when the client does not start it in the project. |
| `FLOW_DIAG_HOME` | Where the list of known projects is kept (default `~/.flow-diag`). |

## The viewer

**Architecture** opens at level 1 and is laid out top to bottom: who uses the system, frontends, services, workers, data stores, then third parties.

| Level | Shows |
| --- | --- |
| 0 Context | Actors, the system as one box, external systems |
| 1 Containers | Everything deployed or running, inside the system boundary |
| 2 Domains | Business domains inside the containers they run in |
| 3 Modules | The modules of one domain, with the boxes they talk to |

Double-click a box with › to open it (it grows into the group that holds its contents); the breadcrumb or `Backspace` goes back up. Lines are merged per pair and kind ("queue · 23"), their width grows with the number of traces, and hovering one lists those traces. Selecting a box fades everything it does not talk to; the panel on the right lists its connections, the processes and traces that touch it, and its entry points. Every screen has its own URL.

**Processes** draws each business process as a swimlane: one lane per actor plus System, time left to right, the happy path on one straight line and other branches below it. Start and end are circles, decisions are diamonds with labelled branches, failures have a red border; the header shows trigger → outcome and the business rules. Click a step and "How it works" lists the trace steps behind it; one click opens that trace with those steps marked. Play walks the happy path; pick a branch at a decision to play that one instead.

**Traces** draws each technical trace as a sequence diagram: one column per actor, container or module in the order they first appear, third parties outside the system boundary. Arrows are styled by kind (requests solid, async dashed, `likely` steps dotted with a badge), answers come back as dashed return arrows, a "later" break marks where the work continues asynchronously, and `condition` steps sit in an "only when" frame. The side panel shows the selected step's action, code links that open in VS Code, its confidence, the business step it implements, and a small containers map with the trace drawn on it.

**Inventory** lists every entry point with its area, container, module, traces and status (covered, not traced, ignored, stale code reference), sortable and filterable, with coverage per area on top. Clicking a row opens its trace.

**Search** (`/`) looks through processes, traces, endpoint paths, task names, modules, file paths and step labels at once; Enter jumps to the result, so typing an endpoint path lands on its trace.

**Export** (on every view): copy the view as Mermaid (renders on GitHub as is), download it as SVG, PNG or a `.mmd` file, or download the whole map as `ARCHITECTURE.md`. In Claude Code, `/flow-diag:export` does the same from the chat.

**Stale references**: the viewer re-checks every code reference against the files on disk; when a file moved or a line no longer exists, a "⚠ N stale references" badge appears and lists them. (When none of the files exist, as with the bundled example, the map is being read without its code and nothing is flagged.)

**Compare** (architecture view): compare the map with the last commit or with any map file. New boxes are marked new, changed ones changed, and removed ones stay as grey ghosts; "Details" lists every added, removed and changed item. `flow-diag diff --git` prints the same list for a pull request description.

**When a map is broken**, the viewer lists the problems grouped by the item they are about ("Container 'api'", "Trace 'checkout'") instead of drawing a half-correct picture. **Copy for agent** puts the file path, every error and the fix instructions on the clipboard, ready to paste into Claude Code, Codex or Cursor; the page redraws as soon as the fixed map is saved.

**Theme**: the button at the top right switches between the system setting, light and dark. Text meets WCAG AA contrast in both themes, and every view works from the keyboard.

The views link up: an architecture box or line lists the processes and traces that use it, a process step opens its trace, `P` on a trace step opens its business step, and `A` draws the trace on the architecture map with numbered steps.

| Key | Action |
| --- | --- |
| `+` `-` `0` | Zoom in, zoom out, fit |
| `Esc` | Clear the selection |
| `/` | Search the whole map |
| `Backspace` | Up one level (architecture) |
| `←` `→` `Space` | Previous / next step, play / pause (traces and processes) |
| `A` | Show the trace on the architecture map (traces) |
| `P` | Open the business process of this step (traces) |

Drag to pan, `Ctrl` + scroll to zoom.

## Development

```bash
npm install
npm run dev:server    # API on 127.0.0.1:4319 (tsx watch)
npm run dev:ui        # UI with hot reload on http://localhost:5319
npm run check         # typecheck, tests, build
npm run build:plugin  # rebuild and copy the runtime into plugin/flow-diag
```

Try it with the example: `node dist/cli.js --project examples/shop`.

The plugin in `plugin/flow-diag` runs a prebuilt, dependency-free bundle from `plugin/flow-diag/runtime/`, so installing it needs no `npm install`. Run `npm run build:plugin` and commit the result whenever the source changes.

## License

MIT

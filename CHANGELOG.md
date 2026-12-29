# Changelog

## 1.0.0-rc.4

Answers you can use on a busy day, simpler pictures, proof that the map is right, and maps that a team can share. Existing maps keep working.

### Impact

- **The answer comes first**: "This change affects 2 journeys: ... Check that: <the rules>".
- **Tests, documents, styles and generated files no longer count as unknown.** A project can add its own patterns (`project.ignore`).
- **New links between business areas** are reported when a change adds one. It never says that a change is safe.

### Pictures

- **Journeys**: the main path first. Other ways through fold into one button ("+2 other ways, 1 can fail") and rejoin where they meet. "What do the lines mean?" explains the rest. The button for all of them is now **Every way**.
- **A small card** beside the box you click, also when the details are closed.
- **How it is built**: at most eight boxes, with the main route from person to data already drawn.
- **Code paths** say each step in a plain sentence, with the code name under it. Names at the top are never cut.
- **Starting points** are grouped by business area, plain sentence first. Internal upkeep is folded at the end.

### For your agent

- **`explain`** gives the rules first, then the code, in about 1,500 tokens at most.
- **"Before you change this"** on each journey, or `flow-diag before <journey>`: rules, files and failure cases to paste into any agent.
- **`setup` tool**: at the end of mapping the agent offers to add its instructions, shows the exact text, and writes only after your yes.
- **A note after each turn** (optional, off by default): `flow-diag setup --turn-note`. One line with the journeys affected. No AI.

### Proof

- **The size of a run is said first**, per area, with advice on sharing it between agents.
- **`spot_check`**: 10 random steps, read again by another agent, with a score.
- **`doctor`** also reports plain words, decisions linked to code and the last spot check. `doctor --report` gives a problem report without code or names.
- Decisions without code, and journeys without an answer to a refusal, are listed.

- **Links that point at a blank line, a comment or a closing bracket** are reported by `check`, `doctor`, `check_refs` and in the viewer, and when a code path is saved. They are never moved by themselves. `check --ci --strict` fails on them.
- **Home shows each user's most important journeys first.** A journey of another user in the same area no longer pushes them back.
- **A warning when one user has more than eight "most important" journeys.** `/flow-diag:simplify` now decides this once, for the whole project.
- **A warning when step titles have slipped by one step.**

### Teams

- **`flow-diag split`** stores one file per journey and code path, so branches that change different things merge without conflicts. `flow-diag join` goes back. Everyone needs this version or newer.
- **`flow-diag publish`** makes one web page with the Simple view only. It is checked for keys, internal addresses and personal data first, and nothing is uploaded.
- `flow-diag export --format json` prints the whole map as one file.

## 1.0.0-rc.3

Anyone can read the map now, not only developers. Saving is safe, and links no longer raise false alarms. Existing maps keep working.

### Simple view

- **Simple is the default**: no code names, addresses or technology names anywhere. **Technical** shows everything as before. The choice is remembered and keeps your place.
- **Home** says what the app is, then lets you follow one kind of user, or what runs by itself.
- **Journeys as a numbered list** beside the picture. "If not..." stands under the step where it is decided. Click a step for what happens, why, and what can go wrong.
- **How it is built** in about eight boxes. Lines appear only for the box you click.
- **Plain text in the map** (all optional): `plain`, `plainName`, `detail`, `why`, `importance` and a `glossary`. Code in them is rejected, jargon and long sentences are warned about. Saving a journey or code path again keeps them.
- **`/flow-diag:simplify`** with the tools `get_plain_todo` and `save_plain` writes what is missing, one area at a time, and continues where it stopped.

### Safe

- **No lost saves** when several agents or programs save at once. Saves wait for each other, and a map changed by hand in between is noticed.
- **Undo**: `flow-diag undo`. Every replaced version is kept on your computer (the last 20, and one a day for a week).
- **The page no longer hangs on "Loading map..."** with several tabs open: they share one live connection.

### True

- **Link checks and repair use the code itself.** Each link remembers the function and line it points at, so moved code is found again and other changes in the same file raise no alarm. Changes to comments and blank lines do not count.
- **Repair never guesses**, never moves a link to a line the step already names, and has nothing left to do when run twice.
- **Reviewing no longer needs a commit.**
- **One status everywhere** (viewer, `doctor`, `check`, `get_status`): "Up to date", "N journeys may be out of date" or "Not checked against the code".
- The main path of a journey no longer runs into a refusal that happens to be listed first.

## 1.0.0-rc.2

The viewer is easier to read, the map keeps up with the code, and it helps with daily changes. Existing maps, tools and links keep working.

### Clear

- **Home page** in plain words: what the app does, the journeys to read first, what it is built from, its business areas, and changes since the last commit. Built from the saved map, without AI.
- **Journeys read from top to bottom** and fit a laptop screen. Labels wrap and are never cut. Ways a journey can fail start folded ("+2 ways this can fail").
- **Architecture in rows** (people, apps, services, background workers, data, outside services). Lines run between the boxes, never through them. Business areas are cards, one per area, with lines for the selected card only.
- **Code paths** narrow their columns to fit and show every label in full.
- **Room for the diagram**: both side panels fold to a rail and can be resized, and this is remembered. On smaller windows the details open over the diagram. `F` shows only the diagram. The header is one line.
- **Every view opens at a readable size**, at the top.
- **Plain words** in the tabs, levels, lists and details, with the technical term beside the level names and in the help.
- **Calmer lists**: areas are folded except the current one, names stay on one line, and recent items come first.
- **Tour and help**: a four-step tour on the first visit, and `?` for the keys and words.
- The layout library (ELK) is replaced by a small layout of our own: same picture every time, no background worker, and a smaller download.
- Dev: `npm run test:browser` checks every view on a laptop and a large screen, in light and dark, on a large made-up map, including accessibility. It runs in CI and replaces the `scripts/*-check.mjs` helpers.

### Trustworthy

- **Repair moved links**: `flow-diag refresh`, the `refresh_links` tool, or **Repair links** in the viewer. A link moves only when git shows where the same line went, or when the function has a single definition in the file. You see every move before it is saved; the rest is listed for a look.
- **"Code changed since this map: N journeys to review"** on the home page. The map records the commit it was checked against (new optional `checked` field), per repository when a folder holds several.
- **`/flow-diag:refresh`** re-reads only the code paths whose code changed. New tool `mark_checked` records the ones that were still right.
- **`flow-diag check --ci`** fails a build on an invalid map or outdated links; `--strict` also on journeys to review.
- **`flow-diag doctor`** finds common problems and says how to fix each.
- The viewer picks the next free port when its own is taken.

### Daily

- **Impact**: `flow-diag impact`, the `impact` tool and `/flow-diag:impact` name the journeys, steps and rules a change touches. Files the map does not know are reported as unknown, never as "no impact".
- **Pull request comment**: a GitHub Action that posts the impact and keeps one comment up to date. It runs in your own CI.
- **Explain**: `flow-diag explain <topic, file or endpoint>` and the `explain` tool.
- **Agent set-up**: `flow-diag setup` adds a short note to CLAUDE.md or AGENTS.md, and `--git-hook` prints the impact after each commit. Both show the text first and change nothing without `--yes`.
- **Test checklist** export: one item per way through a journey, failures included, plus its rules.
- **Code beside a step**: **Show** next to a code link. Only lines the map points at, only inside the project, never `.env` or key files, and only to the viewer's own page.

## 1.0.0-rc.1

Polish: accessibility, performance, themes, and empty and error states. The release candidate for 1.0.

- **Broken maps** get a readable screen: problems grouped by the item they are about, with the item named ("Container 'api'" instead of `containers[0]`), and a **Copy for agent** button that puts the file path, every error and the fix instructions on the clipboard. The same names now appear in every validation error from the MCP tools and `flow-diag validate`, e.g. `containers[0].kind (container 'api'): …`.
- **Empty maps** explain what is missing and how to fill it on every tab, instead of drawing an empty canvas. The inventory says when no entry matches the filters.
- **Theme switch** in the top bar: system, light or dark, remembered per browser. The SVG and PNG exports follow it.
- **Accessibility**: Lighthouse accessibility 100 on every view of the example and of a 200-trace real map, in light and dark, and on the empty and error screens. The light theme's accent, status and box colours were darkened to meet WCAG AA contrast (4.5:1) on every surface; small toggle buttons are at least 24px; box labels include the text shown on screen.
- **Performance**: on a 200-trace, 823-entry real map every view renders in under 0.8 s from a cold start (architecture 0.5 to 0.75 s, the others under 0.25 s). Large inventories render in slices, so the first rows show at once (was 1.1 to 1.7 s). The layout engine starts while the map loads, and architecture layouts are kept between visits, so reopening a map skips layout (0.3 s on a map at the format limits: 30 containers, 300 modules, 500 traces, 2,000 entries).
- **Moving between levels animates**: boxes glide from where they were to their new place, so an opened container grows into the group that holds its domains and going back up folds it again; new boxes fade in and lines appear once the boxes settle. A live update that moves boxes animates the same way. Off when the system asks for reduced motion.
- **Stable pictures on save**: a save that only adds traces over connections that already exist reuses the layout as is, so nothing moves; only the counts change.
- Fixed: after a save that added a trace over an existing connection, its "kind · N" label and trace list could stay stale until you changed level. Cached layouts now keep only positions; names and counts always come from the current map.
- Fixed: on narrow windows the topbar wrapped the logo text and the "Updated" time.
- Removed the leftover 0.x stylesheet rules (about 330 lines).
- Dev: `scripts/m5-check.mjs` checks the error, empty and theme screens and measures first render; `scripts/motion-check.mjs` checks the level animation, layout stability on save and reduced motion.

## 1.0.0-beta.4

Search, inventory, export, stale check and diff.

- **Global search** in the top bar (`/`): processes, traces, entry points, containers, domains, modules and actors, matched on names, endpoint paths (with or without the method or a trailing slash), task names, file paths and the labels inside traces and processes. Results are grouped by type; Enter jumps to the result.
- **Inventory** tab: every entry point with kind, area, container, module, traces and status (covered, not traced, ignored, stale code reference), sortable and filterable, with coverage bars per area. Clicking a row opens its trace.
- **Export** menu on every view: copy Mermaid, download SVG, PNG (2x) or `.mmd`, or the whole map as `ARCHITECTURE.md`. The SVG is drawn from the same layout as the screen, in the current theme. Mermaid output uses `flowchart` and `sequenceDiagram` only; every diagram of the example and of a 200-trace real map was rendered with Mermaid 11 without errors.
- New MCP tool **`export`** (Mermaid for one view, or `.flow-diag/export/ARCHITECTURE.md`), CLI `flow-diag export`, and the `/flow-diag:export` skill.
- **Stale references**: the viewer checks every code reference against the files (re-checked at most every 30 s) and shows a "⚠ N stale references" badge that opens the list, with links to the trace steps. When none of the referenced files exist (the bundled example, or the wrong project directory) nothing is flagged; `check_refs` and `get_status` say to check `project_dir` instead.
- **Map diff**: `flow-diag diff <old> <new>` and `flow-diag diff --git [rev]` list added, removed and changed containers, domains, modules, processes, traces, entry points and containers-level connections. In the viewer, **Compare** with the last commit or a map file marks new and changed boxes and keeps removed ones as ghosts.
- Dev: `scripts/m4-check.mjs` checks search, inventory, the stale badge (by renaming a real file), export and compare on a running viewer.

## 1.0.0-beta.3

The trace and process views. The Journeys tab is gone; the top bar has Architecture, Processes and Traces.

- **Traces** as sequence diagrams: a column per actor, container or module in order of first appearance, with callers on the left and third parties outside the system boundary. Arrows are styled by kind; async hops are dashed and preceded by a "⋯ later ⋯" break; `likely` steps are dotted, hatched and badged; `returns` are drawn as return arrows; a hop from a box to itself is a loop; `condition` steps sit in an "only when …" frame. Column names stay visible while scrolling long traces.
- Trace side panel: the step's action, code references that open in VS Code, confidence, what comes back, the business step it implements, and a mini containers map with the trace path numbered by step (click it, or press `A`, to see the trace on the full architecture map).
- **Processes** as swimlanes: one lane per actor plus System (the starting actor first, outside parties last), the happy path straight left to right, other branches below, loops routed underneath. Start, step, decision, wait, end and failure each have their own shape; the header shows trigger → outcome and the business rules.
- Process side panel: click a step for "How it works", the trace steps that implement it, and open that trace with those steps marked. Play walks the happy path; pick a branch at a decision to play it instead.
- Lists of traces and processes grouped by area, with a filter; processes can also be filtered by who starts them and by trigger.
- Links between the views: architecture boxes and lines open the processes that use them, process steps open their trace, `P` on a trace step opens its business step, `A` draws the trace on the containers map with numbered steps.
- `open_map` with `view: "trace"` or `view: "process"` and an `id` opens those views. Old `view=journeys&flow=…` links open the trace.
- Diagrams open with labels at 12px or larger, reading from the top left; light and dark themes.
- Dev: `scripts/views-check.mjs` checks the trace and process views of a running viewer against the acceptance criteria. Removed the 0.x journey canvas and its layout code.

## 1.0.0-beta.2

The architecture view.

- New **Architecture** tab, the default view, with four levels: 0 context (actors, the system, external systems), 1 containers inside the system boundary, 2 business domains inside their containers, 3 the modules of one domain with its neighbours collapsed to single boxes.
- Laid out by ELK in a Web Worker, top to bottom in tiers (actors, frontends, services, workers, data, external), with orthogonal lines that never cut through a box. The same map always gives the same picture, and layouts are cached so moving between levels is instant.
- Lines are derived from the trace hops and merged per pair and kind, labelled "kind · N traces", thicker for busier links, styled by family (request, async, data, call, message). Hovering a line lists its traces; clicking pins them in the side panel.
- Double-click (or `Enter` twice) opens a box, the breadcrumb and `Backspace` go back up, and selecting a box fades everything it does not talk to.
- Side panel: summary, code paths, connections in and out grouped by kind, processes and traces that touch the box, and its entry points.
- Every box kind has its own colour and icon, in light and dark themes; there is a legend; labels open at 12px or larger.
- The URL holds the level, focus and selection. `open_map` with `view: "architecture"` and an `id` (container, domain or module) or a `level` moves the open tab there.
- Journeys stay available on the second tab until the sequence and process views replace them.
- Dev: `scripts/arch-check.mjs` checks the architecture view of a running viewer against the acceptance criteria.

## 1.0.0-beta.1

The map becomes three linked views (architecture, technical traces, business processes), written phase by phase and validated on every save. This beta ships the new format, tools and skill; the viewer keeps its current look until the next betas. Install it with `npx -y flow-diag@next mcp`.

**Map format v2** ([docs/map-format.md](docs/map-format.md))

- Architecture in levels: `actors`, `containers` (what is deployed or runs: frontends, services, workers, schedulers, realtime servers, databases, caches, queues, storage, third parties), `domains` (business areas) and `modules` (code units inside a domain, with optional components).
- `traces` replace journeys: each step is one hop between two named boxes, with a kind (`http`, `queue`, `webhook`, `db`…), an `async` flag, what crosses the arrow, what the receiver does, what comes back, and `verified` or `likely` confidence.
- `processes`: business flows with actor lanes, decisions with labelled branches, wait and failure nodes, business rules, and `implementedBy` links to trace steps.
- Coverage is derived from each trace's `entry` and `covers`; inventory entries can be `ignored` with a reason.
- 0.x maps are upgraded automatically on read and saved as v2 on the next write, losslessly (tested on a real 51-module, 200-journey, 823-entry map). `flow-diag migrate` upgrades a file without an agent and keeps a `.v1.json` backup.

**MCP tools v2**

- `get_status`, `get_map`, `save_architecture`, `save_inventory`, `save_trace`, `save_process`, `ignore_entries`, `delete`, `check_refs`, `open_map`. They replace `get_coverage`, `save_map` and `save_flow`.
- Phase gates: a trace needs at least one actor, two containers and one domain; a process needs a trace in its area. More than 20 domains needs `force` and a reason.
- Every write is validated and rejected whole, with the field path and the nearest valid id ("did you mean 'order-service'?"). Process labels may not contain code names; `verified` steps need code references and `likely` steps may not have any.
- `delete` refuses while something requires the item and asks for `cascade` when only optional links remain.
- `check_refs` reports missing files, lines past the end of a file, and symbols that moved, with the new line.
- An unchanged save leaves the file byte-for-byte untouched.

**Skill v2**

- `/flow-diag:map` works through eight phases (context, containers, domains, modules, inventory from framework registries, traces, processes, check) and resumes from `get_status`.
- Worked examples for Django + Celery and Next.js + Express, checked against the real server by the test suite.
- `/flow-diag:open` opens a process, a trace or an architecture box.

## 0.2.1

Viewer fixes from the first review on a large real map (51 modules, 200 journeys, 823 entry points).

- Opens readable: the default fit never goes below a zoom where module names are 12px on screen. A map too big to fit opens at its left edge instead of as a thumbnail (it opened at 42% before). Fit-to-screen (`0`) still shows the whole map.
- Select-to-focus: clicking a module keeps it, its neighbours and their connections in full colour and fades everything else.
- The sidebar no longer squeezes its items when there are many journeys, which made the coverage bar overlap the "Journeys" heading.
- Regression test: every module stays inside its layer band for every mix of layer sizes up to 60 per layer.
- Dev: `scripts/shot.mjs` screenshots the running viewer in the installed Chrome and reports layout problems.

## 0.2.0

Map everything, not a starter set.

- `/flow-diag:map` and the `map_project` prompt now map the whole project: the agent inventories every page, endpoint, background job, schedule, webhook, consumer, command and signal, then traces journeys area by area until each is covered.
- New MCP tools: `save_inventory` (record entry points by area) and `get_coverage` (covered/total per area and what is left). `save_flow` takes `covers` to mark entries as covered. Runs resume where the last one stopped.
- Map format: optional `inventory`, optional journey `area`, up to 300 journeys.
- Viewer: journeys grouped by area (collapsible), search matches areas, coverage shown in the overview.
- `get_map` leaves the inventory out by default to keep responses small; `save_map` keeps the saved inventory when the caller leaves it out.

## 0.1.0

First release.

- Viewer: module map grouped by layer, playable request journeys, module details with code links, live updates, multi-project switcher, keyboard shortcuts, light and dark themes.
- MCP server with `get_map`, `save_map`, `save_flow`, `open_map` and the `map_project` prompt. Works with Claude Code, Codex, Cursor, VS Code and other MCP clients.
- Claude Code plugin with `/flow-diag:map` and `/flow-diag:open`.
- CLI: `serve`, `mcp`, `validate`.
- Viewer security: loopback only, Host header check against DNS rebinding, same-origin JSON-only writes, strict Content Security Policy.

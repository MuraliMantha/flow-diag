---
name: map
description: Map this project with flow-diag as three linked views (architecture from deployed containers down to modules, technical traces of every page, endpoint, job, webhook and consumer, and business processes in plain words), then open it in the browser. Resumes where the last run stopped. Use when the user wants to understand, explain, document or visualise how the project works, its architecture, its business flows, or how a request flows through the code.
argument-hint: "[area to map, e.g. billing]"
allowed-tools: Read Grep Glob mcp__plugin_flow-diag_flow-diag__get_status mcp__plugin_flow-diag_flow-diag__get_map mcp__plugin_flow-diag_flow-diag__save_architecture mcp__plugin_flow-diag_flow-diag__save_inventory mcp__plugin_flow-diag_flow-diag__save_trace mcp__plugin_flow-diag_flow-diag__save_process mcp__plugin_flow-diag_flow-diag__ignore_entries mcp__plugin_flow-diag_flow-diag__delete mcp__plugin_flow-diag_flow-diag__check_refs mcp__plugin_flow-diag_flow-diag__open_map mcp__plugin_flow-diag_flow-diag__refresh_links mcp__plugin_flow-diag_flow-diag__mark_checked mcp__plugin_flow-diag_flow-diag__get_plain_todo mcp__plugin_flow-diag_flow-diag__save_plain mcp__plugin_flow-diag_flow-diag__spot_check
---

# Map this project with flow-diag

Build a complete, accurate map of this project in three linked views. The user explores it in the flow-diag viewer.

- **Architecture**: actors, containers (what is deployed or runs), domains (7–15 business areas) and modules (code units inside a domain).
- **Technical traces**: hop-by-hop sequences between those boxes, naming the real functions and the code lines you read.
- **Business processes**: what happens, in business words, with actor lanes, decisions, failure paths and the outcome. Each step links to the trace steps that implement it.

The **inventory** of entry points measures coverage: every page, endpoint, job, webhook and consumer must be covered by a trace, or ignored with a reason.

Area requested by the user (may be empty): $ARGUMENTS

If an area was given, do phases 5–7 for that area only and leave the rest of the map alone (phases 1–4 still apply if they are incomplete). Otherwise cover the whole project.

Work through every phase without stopping to ask for permission. Coverage is the goal; accuracy is the rule.

Worked examples of every tool call, for two common stacks: [Django + Celery](references/example-django-celery.md) and [Next.js + Express](references/example-nextjs-express.md). Read the one closest to this project before phase 1.

## Phase 0: Resume

If the map is complete and only the code moved on, use `/flow-diag:refresh` instead.

Call `get_status`. It lists each phase as done or not, the coverage per area, and what to do next. It also gives the size of the work left ("94 entry points to trace in 5 areas"). When it calls the run big, tell the user that size and that they can do one area at a time (`/flow-diag:map billing`), then go on unless they stop you. Continue from the first incomplete phase. Keep existing ids stable: rename by changing `name`, never `id`.

If it says the map was upgraded from format v1, the old modules sit in placeholder domains (`ungrouped`, `platform`) and placeholder actors. Phases 1 and 3 replace them; `delete` the placeholders once nothing uses them.

## Phase 1: Context (L0)

Read the README, CLAUDE.md / AGENTS.md and docs/, plus env and config files: settings modules, `docker-compose*.yml`, Dockerfiles, Procfile, `railway.json`, `vercel.json`, `fly.toml`, Terraform, CI deploy workflows, `.env.example`.

Save with `save_architecture` (it accepts any subset and merges by id; send `project` with the name and one-line description):

- **actors**: every kind of human user (each role: learner, instructor, admin…), schedulers, and third parties that call in (a payment provider sending webhooks).
- **external containers** (`kind: "external"`): every third-party service the code calls. Find them from SDK imports and env var names (`STRIPE_`, `AWS_`, `S3_`, `SENTRY_`, `OPENAI_`, `SENDGRID_`, `TWILIO_`, `GOOGLE_`…).

## Phase 2: Containers (L1)

Every deployable or runnable unit:

- frontends (each web app, admin app, mobile app)
- API servers
- worker processes, **one per queue** when queues are routed separately
- schedulers (Celery beat, cron)
- realtime servers (Channels/ASGI, socket servers)
- databases, caches, brokers and storage

Sources: Dockerfiles, compose services, Procfiles, deploy scripts, and settings such as `CELERY_BROKER_URL`, `CELERY_TASK_ROUTES`, `CHANNEL_LAYERS`, `DATABASES`, `CACHES`. Set `tech`, `runtime` (where it runs) and `paths` where known.

## Phase 3: Domains (L2)

Group the code into **7–15 business domains**, in the vocabulary the developers use.

- One Django app, NestJS module or package is **not** automatically one domain. Merge closely related ones: `users` + `rbac` + `locations` → "Identity & Access"; `subscriptions` + `products` + `bundles` → "Billing & Catalogue".
- Write the merge reasoning in the domain `summary`.
- List the containers each domain runs in (`containers`).

## Phase 4: Modules (L3)

For each domain, one module per real app or package, with `domain`, `container` and `paths`. Add `components` for the key views, services, models and tasks when they help a reader find their way.

Phases 1–4 can be saved in one `save_architecture` call or several.

## Phase 5: Inventory

List everything a trace can start from, each with `kind`, `name`, `area` (a domain id), `code`, and `container` / `module` where clear:

- `page`: every frontend route or screen
- `endpoint`: every API route, including each viewset action
- `task` and `schedule`: every background job and periodic job
- `webhook`: every inbound third-party callback
- `consumer`: every websocket consumer, channel or queue subscriber
- `command` and `signal`: management/CLI commands, signal and event handlers that change data

Build it from the framework's own registry where the project can run it safely, not with regexes:

- Django: `python manage.py show_urls` if django-extensions is installed, or the URL resolver (`get_resolver()`); for DRF routers, every registered viewset and `@action`.
- Celery: `app.tasks` and `beat_schedule` / `CELERY_BEAT_SCHEDULE`.
- Next.js: the `app/` or `pages/` tree (`page.tsx`, `route.ts`).
- Express / Fastify / NestJS: the router stack, or the route decorators.

If you cannot run them, read the routing code itself. Save with `save_inventory` one area at a time (`replace_area` drops entries that are gone). Mark health checks, debug routes and framework admin with `ignore_entries` and a reason.

## Phase 6: Technical traces

For every uncovered entry, trace from the trigger to the final effect and save it with `save_trace`, then go on to the next. `get_status` lists the uncovered entries, by area.

- Each step is one hop between **two named boxes** (an actor, container or module id), with a `kind`: `http`, `ws`, `queue`, `event`, `webhook`, `db`, `cache`, `storage`, `call`, `email`, `sms`, `push` or `return`. `from == to` is an internal hop.
- `label` is what crosses the arrow (`POST /api/v1/orders/`, `send_receipt task`). The title (`label`) names what this step does, not what the previous step passed on. `action` is what the receiving box does, **naming the real function, class or component**.
- An async hand-off (enqueue, `transaction.on_commit`, a webhook that arrives later) MUST be its own step with `async: true`.
- Add `returns` for request/response hops (`201 + order id`, `302 to the Stripe page`).
- Cite the line with the code itself: not a blank line, a comment or a closing bracket.
- Cite only lines you read, as `path:line` or `path:start-end`, with `confidence: "verified"`. Anything you could not confirm is `confidence: "likely"` with no `code`.
- `entry` is the inventory entry that starts the trace (by name, or `{ kind, name }` if two kinds share the name). `covers` lists the other entries the same trace exercises, such as related CRUD endpoints of one resource.
- `area` is the domain id.

After each area, call `get_status` and continue with the next area.

**Sharing the work.** If you can run several agents, give each one business area: it saves only the entry points, code paths and journeys of that area. Only one agent (you) changes what all areas share: people, running parts, business areas, modules and the links between them. Saves wait for each other, so nothing is lost.

## Phase 7: Business processes

For each user-meaningful outcome, write a process with `save_process` in **business language**: who starts it (`actor`), the `trigger`, the `outcome`, and `nodes`:

- exactly one `start`; `step`s and `wait`s with `next: ["node-id"]`; `decision`s with two or more labelled branches `next: [{ "when": "Paid", "to": "…" }, …]`; at least one `end`; `failure` nodes for the ways it goes wrong.
- `actor` on a node is its lane: an actor id, or `"system"`.
- Link each step to the trace steps that implement it: `implementedBy: [{ "trace": "checkout", "steps": [2, 3] }]` (steps are 1-based). Link `decision` and `failure` nodes as well, to the step whose code decides or refuses; aim for 8 in 10 decisions.
- When payment, sign-in, permission or an outside service is involved, ask "What happens when this is refused?", read the code, and add a `failure` node with the answer.
- A process often spans several traces: "Learner subscribes" = the checkout trace + the payment webhook trace + the welcome-email task trace.
- One process per real business capability, not one per endpoint. A typical app has 30–80. CRUD-only screens ("Admin manages locations") can share one "Manage reference data" process.
- Put business rules you read in the code in `rules` ("A refund is only possible within 14 days").

A process can only be saved once its area has at least one trace.

## Phase 8: Check and show

1. Run `refresh_links`, then `check_refs`, and fix every stale reference it lists (re-read the code; update the trace with the new line, or downgrade the step to `likely`).
2. Write the plain words: call `get_plain_todo`, write what it lists with `save_plain`, and repeat until nothing is left. Short everyday sentences for someone who does not code; no code, technology names or jargon. If you run out of room, say that `/flow-diag:simplify` continues it.
3. Once every phase is complete and you have read the code behind every trace in this run, call `mark_checked` without ids: it records the commit the map is true for.
4. Spot check: call `spot_check`. It picks 10 random steps. Have an agent that did not write the map read the code and judge them (if you cannot start one, re-read the code yourself), then call it again with the results. Fix what is wrong.
5. Call `open_map` with `view: "architecture"` and `level: 1`, or with `view: "process"` and the most important process id.
6. Report to the user, briefly: the spot check score as it is ("9 of 10 correct"), coverage per area (covered/total), the number of processes and traces, how many steps are `likely`, and anything you could not confirm. If you had to stop early, say what remains: the next run resumes from `get_status`.
7. Offer to let agents use the map by themselves: call `setup` with `what: "instructions"` and no `confirm`. It returns the exact text and the file. Show both, ask, and call it again with `confirm: true` only on a yes. In Claude Code also offer `what: "turn-note"` in one sentence. Do not ask again if they say no.

## Writing rules

- Never invent endpoints, functions, files, services or business rules.
- Process labels: no code names. Trace actions: always code names.
- Prefer framework registries over grep for the inventory.
- If a phase would exceed a size guard, regroup instead of forcing.
- When a tool rejects a write, nothing was saved: fix exactly what the errors say (they name the field and suggest the nearest valid id) and send it again.

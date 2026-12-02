---
name: map
description: Map this project's whole architecture with flow-diag, covering every page, endpoint, background job, webhook and consumer with a traced journey, then open it in the browser. Resumes where the last run stopped. Use when the user wants to understand, explain, document or visualise how the project works, its modules, or how a feature or request flows through the code.
argument-hint: "[area to map, e.g. billing]"
allowed-tools: Read Grep Glob mcp__plugin_flow-diag_flow-diag__get_map mcp__plugin_flow-diag_flow-diag__get_coverage mcp__plugin_flow-diag_flow-diag__save_map mcp__plugin_flow-diag_flow-diag__save_inventory mcp__plugin_flow-diag_flow-diag__save_flow mcp__plugin_flow-diag_flow-diag__open_map
---

# Map this project with flow-diag

Build a complete, accurate map of this project: every module, and a traced journey for everything in the code that starts one. The user explores it in the flow-diag viewer.

Area requested by the user (may be empty): $ARGUMENTS

If an area was given, do every step below for that area only and leave the rest of the map alone. Otherwise cover the whole project.

Work through all phases without stopping to ask for permission. Coverage is the goal; accuracy is the rule: never invent anything.

## 1. Resume

Call `get_coverage`. If the map already has an inventory, go straight to phase 4 and work through the entries it lists as not covered. Keep existing ids stable.

## 2. Inventory everything

Read the project's own docs first (CLAUDE.md, AGENTS.md, README, docs/), then find every entry point in the code itself, not only the docs. Use Glob and Grep to sweep for:

- `page`: frontend routes and screens: router config, `pages/` or `app/` directories, navigation menus.
- `endpoint`: API routes: `urls.py` and DRF routers and viewset `@action`s; Express, Nest, Fastify or Next.js route handlers; controllers.
- `task` and `schedule`: background jobs (`@shared_task`, queue workers, cron, Celery beat).
- `webhook`: inbound callbacks from third parties (Stripe, payments, email, auth providers).
- `consumer`: websocket consumers, channels, queue subscribers.
- `command` and `signal`: management or CLI commands, and signal or event handlers that change data.

Give each entry an `area` (the feature it belongs to, e.g. "Auth", "Billing", "Courses") and a `code` reference to where it is defined.

## 3. Modules, then the inventory

Choose the modules: each frontend app, the shared core (API layer, auth, database, cache, workers, realtime, storage), one module per real feature app or package, and each external service. Use the names developers use and set `paths` to where the code lives. Layers: `frontend`, `core`, `feature`, `external`.

Save the modules with `save_map` (flows may be empty at first). Then save the inventory with `save_inventory`, one area at a time.

## 4. Trace journeys, area by area

For each area, trace a journey for every uncovered entry. One journey per user-meaningful action ("Learner subscribes to a plan"); related CRUD endpoints of one resource may share one "Manage X" journey; jobs, schedules and webhooks get their own.

Trace each journey from the UI event, or the job or webhook trigger, to its final effect. Each step is one hop:

- `module`: which module acts.
- `action`: what it does, in one or two sentences, naming the real function, class, view or component.
- `payload`: what it hands on, such as an endpoint, event, task, model or message.
- `code`: references like `apps/billing/views.py:88`, only for lines you actually read.

Save each journey as soon as it is traced with `save_flow`, setting `area` and listing the inventory entries it covers in `covers`. After each area, call `get_coverage` and move on to the next area. Continue until nothing is left uncovered.

Never invent endpoints, functions or files. If you could not confirm a step, say "likely" in the action and leave `code` empty. Entries that start no real journey (health checks, debug routes) can share one short "Platform and health" journey.

## 5. Show it

Call `open_map`, passing `flow_id` for the most useful journey. Finish with a short report: coverage per area (covered/total), the journeys added, and anything you could not confirm. If you had to stop before full coverage, say what remains and that running `/flow-diag:map` again continues from there.

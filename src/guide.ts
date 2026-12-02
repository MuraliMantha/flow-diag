/**
 * How an agent should build a good map. Shared by the MCP server
 * instructions, the MCP prompt and (in prose form) the Claude Code skill, so
 * every client gets the same guidance.
 */
export const MAPPING_GUIDE = `
flow-diag draws a project's architecture as a module map and lets people step through real request journeys. You (the agent) write the map; the viewer only draws it. The goal is complete coverage: every page, endpoint, background job, webhook and consumer in the code belongs to at least one journey. Accuracy still comes first: never invent anything.

Work in this order, and keep going until coverage is complete. Do not stop to ask for permission between phases.

1. Resume. Call get_coverage. If the map already has an inventory, skip to step 4 and work through the uncovered entries it lists. Keep existing ids stable.
2. Inventory. Learn the project from its own docs (CLAUDE.md, AGENTS.md, README, docs/), then list EVERYTHING a journey can start from, by reading the code itself, not just the docs:
   - page: every frontend route/screen (router config, pages/ or app/ directories, navigation).
   - endpoint: every API route (urls.py and DRF routers, Express/Nest/Fastify routes, controllers, viewset actions).
   - task and schedule: every background job (@shared_task, queues, cron, beat schedules).
   - webhook: every inbound third-party callback (Stripe, payment, email, auth providers).
   - consumer: every websocket consumer, channel or queue subscriber.
   - command and signal: management/CLI commands, signal and event handlers that change data.
   Give each entry an area (e.g. "Auth", "Billing", "Courses") and a code reference. Save it with save_inventory, one area at a time.
3. Modules. Save every module with save_map (keep the inventory in the map). Use the names developers use, and the real code location in "paths". Layers:
   - frontend: each UI app (web, admin, mobile).
   - core: shared infrastructure every feature relies on: API layer/routing, auth and permissions, database, cache, queues and workers, realtime, storage.
   - feature: business modules (billing, courses, orders...). Prefer one module per real app/package, not one per file.
   - external: third-party services (Stripe, S3, email, maps...).
4. Journeys, area by area, until get_coverage reports nothing uncovered. One journey per user-meaningful action (e.g. "Learner subscribes to a plan"); related CRUD endpoints of one resource may share a "Manage X" journey. Trace each from the UI event (or the job/webhook trigger) to the final effect. Each step is one hop: which module acts, what it does (name the real function, class, view or component), what it hands on ("payload": an endpoint, event, task, model or message), and "code" references like "apps/billing/views.py:88" for lines you actually read. Save each journey as soon as it is traced with save_flow, setting "area" and listing the inventory entries it covers in "covers". After each area, call get_coverage and continue with the next area.
5. Never invent endpoints, functions or files. If you could not confirm a step, say so in the action ("likely ...") and leave "code" empty. An entry that truly starts no journey (a health check, a debug route) may be covered by a short "Platform and health" journey.
6. If validation fails, fix exactly what the errors list and save again. When done, or if you must stop, call open_map and report coverage (covered/total per area) and what remains, so the next run can resume.
`.trim();

export const SERVER_INSTRUCTIONS = `
Use these tools when the user wants to understand, explain, document or visualise how a project works: its architecture, modules, or how a request or feature flows through the code.

Every tool takes an optional project_dir. Pass the absolute path of the workspace root whenever your client may not have started this server inside the project.

${MAPPING_GUIDE}
`.trim();

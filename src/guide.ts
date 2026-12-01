/**
 * How an agent should build a good map. Shared by the MCP server
 * instructions, the MCP prompt and (in prose form) the Claude Code skill, so
 * every client gets the same guidance.
 */
export const MAPPING_GUIDE = `
flow-diag draws a project's architecture as a module map and lets people step through real request journeys. You (the agent) write the map; the viewer only draws it. Accuracy matters more than coverage.

1. Start with get_map. If a map exists, update it rather than starting over: keep ids stable so links and history stay meaningful.
2. Learn the project from its own docs first (CLAUDE.md, AGENTS.md, README, docs/), then confirm against code: package manifests, app/module folders, URL routes, background job config, websocket routing, external SDK clients.
3. Modules (8-40 is typical). Use the names developers use, and the real code location in "paths". Layers:
   - frontend: each UI app (web, admin, mobile).
   - core: shared infrastructure every feature relies on: API layer/routing, auth and permissions, database, cache, queues and workers, realtime, storage.
   - feature: business modules (billing, courses, orders...).
   - external: third-party services (Stripe, S3, email, maps...).
4. Flows (3-8 to start). Pick the journeys a new developer most needs: the money path, the core user action, an admin action, a background or webhook path. Trace each one through the code from the UI event to the final effect. Each step is one hop: which module acts, what it does (name the real function, class, view or component), what it hands on ("payload": an endpoint, event, task, model or message), and "code" references like "apps/billing/views.py:88" for lines you actually read.
5. Never invent endpoints, functions or files. If you could not confirm a step, say so in the action ("likely ...") and leave "code" empty.
6. Save with save_map (whole map) or save_flow (one journey plus any new modules), then call open_map so the user can see it. If validation fails, fix exactly what the errors list and save again.
`.trim();

export const SERVER_INSTRUCTIONS = `
Use these tools when the user wants to understand, explain, document or visualise how a project works: its architecture, modules, or how a request or feature flows through the code.

Every tool takes an optional project_dir. Pass the absolute path of the workspace root whenever your client may not have started this server inside the project.

${MAPPING_GUIDE}
`.trim();

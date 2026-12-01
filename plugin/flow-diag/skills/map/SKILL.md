---
name: map
description: Create or update the flow-diag architecture map for this project, then open it in the browser. Use when the user wants to understand, explain, document or visualise how the project works, its modules, or how a feature or request flows through the code.
argument-hint: "[area to focus on, e.g. billing]"
allowed-tools: Read Grep Glob mcp__plugin_flow-diag_flow-diag__get_map mcp__plugin_flow-diag_flow-diag__save_map mcp__plugin_flow-diag_flow-diag__save_flow mcp__plugin_flow-diag_flow-diag__open_map
---

# Map this project with flow-diag

Build an accurate map of this project's modules and trace real request journeys through them. The user will explore it in the flow-diag viewer, so accuracy matters more than coverage.

Focus requested by the user (may be empty): $ARGUMENTS

## Steps

1. Call `get_map`. If a map exists, update it instead of starting over and keep existing ids stable. If the user named an area, work on that area and leave the rest of the map alone.
2. Learn the project from its own docs first (CLAUDE.md, AGENTS.md, README, docs/), then confirm against the code: package manifests, app or module folders, URL routes, background job config, websocket routing, and clients for external services.
3. Choose modules, usually 8 to 40. Use the names developers already use, and set `paths` to where the code really lives. Pick the layer:
   - `frontend`: each UI app (web, admin, mobile).
   - `core`: shared infrastructure: API layer and routing, auth and permissions, database, cache, queues and workers, realtime, storage.
   - `feature`: business modules (billing, courses, orders and so on).
   - `external`: third-party services (Stripe, S3, email, maps and so on).
4. Choose journeys, 3 to 8 to start: the money path, the main user action, an admin action, and a background or webhook path. If the user named an area, trace journeys in that area.
5. Trace each journey through the code from the UI event to the final effect. Each step is one hop:
   - `module`: which module acts.
   - `action`: what it does, in one or two sentences, naming the real function, class, view or component.
   - `payload`: what it hands on, such as an endpoint, event, task, model or message.
   - `code`: references like `apps/billing/views.py:88`, only for lines you actually read.
6. Never invent endpoints, functions or files. If you could not confirm a step, say "likely" in the action and leave `code` empty.
7. Save with `save_map` for a new or reworked map, or `save_flow` to add or replace one journey (pass any new modules with it). If validation fails, fix exactly what the errors list and save again.
8. Call `open_map`, passing `flow_id` for the most useful journey, so the user sees the result.

Finish with a short summary: the modules you mapped, the journeys you traced, and anything you could not confirm.

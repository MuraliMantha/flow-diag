/**
 * How an agent builds a good map. Shared by the MCP server instructions and
 * the `map_project` prompt; the Claude Code skill says the same in more
 * detail. Keep the three in step.
 */
export const MAPPING_GUIDE = `
flow-diag models a project as three linked views, written by you (the agent) and drawn by the viewer:
- Architecture: actors, containers (what is deployed or runs), domains (7-15 business areas), modules (code units inside a domain).
- Technical traces: hop-by-hop sequences between those boxes, with the real function names and code lines.
- Business processes: what happens in business words (actor lanes, steps, decisions, failure paths, outcome), each step linked to the trace steps that implement it.
The inventory of entry points measures coverage: every page, endpoint, job, webhook and consumer must be covered by a trace (or ignored with a reason).

Work through the phases in order without stopping to ask. Call get_status first: it says which phase is incomplete and what to do next. Keep ids stable across runs.

1. Context. Read README, CLAUDE.md/AGENTS.md, docs/, and deploy config (Dockerfiles, docker-compose, Procfile, railway/vercel/fly config, Terraform, CI deploy jobs, settings files). Save actors (every human role, schedulers, third parties that call in) and external containers (every third-party service the code calls: search SDK imports and env var names such as STRIPE_, AWS_, SENTRY_, OPENAI_).
2. Containers. Every deployable or runnable unit: frontends, API servers, a worker per queue, schedulers (beat/cron), realtime servers, databases, caches, brokers, storage. Set runtime where known.
3. Domains. Group the code into 7-15 business domains in developer vocabulary. One app/package is not automatically one domain: merge closely related ones (users + rbac + locations -> "Identity & Access") and say why in the summary.
4. Modules. One per real app or package, each with domain, container and paths; optional components (key views, services, models, tasks).
   Save 1-4 with save_architecture (any subset, merged by id).
5. Inventory. Every page, endpoint, task, schedule, webhook, consumer, command and signal, each with area, code, container and module, saved with save_inventory one area at a time. Prefer the framework's own registry when the project can run it safely (Django URL resolver, Celery app.tasks and beat_schedule, the Next.js app/ tree, Express router stack); otherwise read the routing code. Mark health checks and debug routes with ignore_entries.
6. Traces. For every uncovered entry, trace from trigger to final effect with save_trace. Each step is one hop between two named boxes (actor, container or module) with a kind (http, ws, queue, event, webhook, db, cache, storage, call, email, sms, push, return). An async hand-off (enqueue, on_commit, a webhook that arrives later) is its own step with async: true. Add "returns" for request/response hops. Cite only lines you read (confidence "verified"); otherwise confidence "likely" and no code. List the inventory entries each trace covers.
7. Processes. One per real business capability (typically 30-80 for an app; CRUD-only admin screens can share one "Manage reference data" process), saved with save_process: actor, trigger, outcome, nodes (start, step, decision, wait, end, failure) in plain business words with actor lanes, decisions with labelled branches, failure paths. Link each step to the trace steps that implement it (implementedBy); one process often spans several traces (checkout + payment webhook + welcome email). Link decisions and failures too: to the step whose code decides or refuses. Whenever payment, sign-in, permission or an outside service is involved, answer "What happens when this is refused?" with a failure node.
8. Plain words. The viewer opens in a Simple view for people who do not code. Call get_plain_todo and write what it lists with save_plain, one area at a time: short everyday sentences, no code, no technology names, no jargon.
9. Check and show. Run check_refs and fix stale references, call open_map, and report coverage per area, the process count, likely steps and anything you could not confirm. If you must stop early, say so: the next run resumes from get_status.

Keeping it true, and using it:
- After code changes, do not re-map. Call refresh_links, then impact with since_map: true; re-read only the affected traces and save_trace the ones that changed or mark_checked the ones still right.
- Before reading code you do not know, call explain with the topic, file or endpoint. Before finishing a change, call impact and report the affected processes and rules, and the changed files the map does not know (unknown is never "no impact").

Writing rules:
- Never invent endpoints, functions, files, services or business rules.
- Process labels: no code names. Trace actions: always code names.
- If a phase would exceed a size guard (more than 20 domains), regroup instead of forcing.
- When a tool rejects a write, fix exactly what the errors say and send it again.
`.trim();

export const SERVER_INSTRUCTIONS = `
Use these tools when the user wants to understand, explain, document or visualise how a project works: its architecture, its business processes, or how a request flows through the code.

Every tool takes an optional project_dir. Pass the absolute path of the workspace root whenever your client may not have started this server inside the project.

${MAPPING_GUIDE}
`.trim();

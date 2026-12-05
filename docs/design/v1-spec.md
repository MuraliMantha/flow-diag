# flow-diag v1.0: Rebuild Specification

> Design specification for flow-diag 1.0, written from user feedback on 0.2.0 against a real client codebase. Client names, paths and code identifiers have been replaced.

**Status:** spec for a full rebuild of v0.2.0
**Date:** 2026-12-03
**Audience:** the developer (and the Claude Code session) rebuilding the plugin
**Source of review:** v0.2.0 tested in Chrome against a real production codebase (a Django/DRF + Celery + Channels backend with two Next.js frontends): 51 modules, 200 journeys, 823 entry points, 100% coverage.

> **For the Claude session building this:** read the whole document before writing code. Sections 5–8 are the contract (data model, MCP tools, agent skill, viewer). Section 12 is the build order. Each phase has acceptance criteria, and a phase is not done until they pass. Do not invent features outside this spec without asking. Where this spec says "MUST", it is a requirement. "SHOULD" is a strong default.

---

## Contents

1. Verdict
2. What v0.2.0 gets right (keep)
3. What is wrong: findings with root causes
4. The core principle: three separate views
5. Data model v2 (`map.json`)
6. MCP tools v2
7. Agent skill v2 (how the map gets written)
8. Viewer specification
9. Layout and rendering engines
10. Export, stale check, diff
11. Migrating from v1
12. Build plan with acceptance criteria
13. Test plan
14. Worked example (all three views for one process)
15. Non-goals
16. Final acceptance test

---

## 1. Verdict

v0.2.0 collects **good data**: a complete inventory of entry points, real code references, and step-by-step journeys. The viewer **throws the structure away**:

- **No architecture.** The map is a flat grid of identical boxes with every connection drawn at once. You cannot tell what is deployed, what calls what, or what is synchronous and what is queued.
- **No flow.** Playing a journey moves a highlight across that same grid. There is no visible order, direction, return or async hand-off.
- **No split between architecture and business process.** One picture is used for both. Infrastructure (Redis), business code (a "Locations" app) and outside services (Stripe) are equal boxes. Journeys are written as technical traces ("Admin portal → Access control → PostgreSQL"), not as business processes with an actor, decisions and an outcome.
- **Unreadable by default.** It opens at 42% zoom with labels of about 6px.

A new engineer opening it cannot answer the three basic questions:

1. What are the deployable parts?
2. How does a request travel through them?
3. What business processes exist, and what happens in each?

The rebuild fixes this with **three separate views** (architecture, business flow, technical trace) that link to each other, a **schema that knows the difference**, and a **real layout engine**.

---

## 2. What v0.2.0 gets right (keep)

| Keep | Why |
|---|---|
| The agent writes the map through MCP tools, which validate it | Accurate, repeatable, no manual drawing |
| The **inventory + coverage** model (`get_coverage`, every entry point must be in a journey) | The strongest idea in the product. It is what makes the map complete instead of a sketch |
| Real `code` references (`path:line`) that open in the editor | Trust: every claim can be checked |
| "Never invent; mark unconfirmed steps" rule | Accuracy |
| Deterministic layout; agents never supply coordinates | Maps diff cleanly in git |
| Local viewer with live reload | Fast feedback while the agent works |
| Resume from a partial map | Large codebases take several runs |

---

## 3. What is wrong: findings with root causes

### 3.1 Root causes in the code

| # | Root cause | Location in v0.2.0 |
|---|---|---|
| R1 | **The layout is a hand-rolled grid.** It has 4 fixed columns (frontend, core, feature, external), and feature modules are chunked into rows of 6 **in the order they arrive**. Position carries no meaning. Related modules are not near each other, and crossings are not minimised. | `src/shared/layout.ts:52-95` (`MAX_FEATURE_ROWS = 6`, `chunk()`) |
| R2 | **Every edge is drawn all the time** in one SVG layer. With 50 nodes and 200 journeys this becomes an unreadable grey mass. Selection does not isolate anything. | `ui/src/components/MapCanvas.tsx:204` |
| R3 | **The schema has one level.** A module is `{id, name, layer, tech, summary, paths}`. There are no groups or domains, no deployable containers, no runtime, no actors, and no explicit edges. "Layer" mixes concerns: a Django app and Postgres differ only by colour. | `src/shared/model.ts`, `src/shared/schema.ts`, `docs/map-format.md` |
| R4 | **Steps have no direction or type.** A step is `{module, action, payload, code}`, with no `from` or `to` and no sync, queue, websocket, webhook or return marker. The viewer cannot draw "API enqueues task → worker runs later" or "Stripe calls us back". | `docs/map-format.md` (step table) |
| R5 | **There is no business layer.** A flow has `name`, `area`, `summary` and `steps` only. There is no actor, trigger, outcome, decision, branch or failure path. Every journey is a technical trace. | same |
| R6 | **The skill tells the agent to make a flat map**: "one module per real feature app or package". On a Django monolith that gives 40+ peer boxes. | `plugin/flow-diag/skills/map/SKILL.md` |
| R7 | **There is no zoom by level.** All modules are rendered at once. Usable architecture tools show about 5–12 items per view and let you drill in. | `ui/src/App.tsx`, `MapCanvas.tsx` |

### 3.2 Drawbacks observed in Chrome

**Overview**

1. 51 identical boxes in a grid with hundreds of crossing hairlines. There is no information in the picture.
2. The default zoom of 42% makes node text unreadable.
3. An extra external module ("Marketing tags") renders outside its band. The second column overflows the band.
4. There is no legend: colours, bands and line meaning are unexplained.
5. The project description at the top is the only architecture statement on screen.

**Journey playback**

6. Play moves a highlight between boxes inside the hairball. The order, direction, returns and async gaps are invisible.
7. Consecutive steps in the same module (view → service → model) produce no visible change.
8. The right panel holds all the real information (action text, code paths). The diagram adds nothing to it.
9. Long code paths wrap over 2–3 lines in narrow cards.

**Navigation**

10. 200 journeys sit in one long scroll grouped by area. There are no filters by actor, trigger type or module.
11. Search matches journey titles only. It does not find endpoint paths, task names, file paths or model names.
12. Clicking a module lists 15+ unordered "talks to" chips and does not focus the canvas on that module.
13. There is no breadcrumb or "where am I".

**Visual bugs**

14. The sidebar coverage bar overlaps the "JOURNEYS" heading.
15. The external band overflows (see 3).

**Missing**

16. No export (PNG, SVG, Mermaid, Markdown), so the map cannot be used in docs, pull requests or onboarding.
17. No stale detection when code moves.
18. No way to see what changed between two map versions.

---

## 4. The core principle: three separate views

Architecture and business flow answer **different questions** and need **different diagrams**. v0.2.0 merges them into one, which is the main reason it reads as noise.

| | **Architecture view** | **Business flow view** | **Technical trace view** |
|---|---|---|---|
| Question | What is the system made of and how are the parts connected? | What happens when someone does something, in business terms? | How does the code carry out that process, hop by hop? |
| Audience | Engineers, architects, DevOps | Product, QA, support, new engineers, clients | Engineers debugging or extending |
| Diagram type | C4-style boxes and labelled lines (static) | Flowchart / BPMN-lite: actor lanes, steps, decisions, branches, outcomes | Sequence diagram: lifelines, arrows, returns, async gaps |
| Building blocks | Actors, containers, domains, modules, external systems, typed edges | Actors, business steps, decisions, outcomes, failure paths | Modules or containers, calls, payloads, code references |
| Vocabulary | "Django API → Redis (Celery broker)" | "Learner chooses a plan → pays → gets access → receives welcome email" | "CheckoutStartView → CheckoutService.create_session → stripe.checkout.sessions.create" |
| Class names? | Only at the deepest level | **Never** | Yes |
| Changes when | The system is re-architected | A feature or business rule changes | Code is refactored |

### 4.1 How the views link (the key feature)

```
BUSINESS FLOW                 TECHNICAL TRACE                    ARCHITECTURE
"Learner pays"  ──step──▶  hops 1-4 (FE → API → Stripe)  ──hop──▶  Learner FE → Django API → Stripe
     │                            │                                      (edges highlighted)
     └── decision "payment ok?" ──┴── webhook hops 5-9 ───────────────▶  Stripe → Django API → Postgres
```

- Every **business step** lists the **technical steps** that carry it out (`implementedBy`).
- Every **technical step** names a `from` and `to` that exist on the **architecture** map.
- In the viewer:
  - Clicking a business step opens its trace.
  - Clicking a trace arrow highlights that path on the architecture map.
  - Clicking an architecture edge lists every business process that uses it.

This turns three pictures into one navigable model: **what the business does → how the code does it → where that code runs.**

---

## 5. Data model v2 (`map.json`)

### 5.1 Top level

```jsonc
{
  "schemaVersion": 2,
  "project":    { "name": "…", "description": "…", "repoUrl": "https://github.com/org/repo" },
  "actors":     [ /* 5.2 */ ],
  "containers": [ /* 5.3 architecture L1 */ ],
  "domains":    [ /* 5.4 architecture L2 */ ],
  "modules":    [ /* 5.5 architecture L3 */ ],
  "edges":      [ /* 5.6 optional explicit edges */ ],
  "processes":  [ /* 5.7 business flows */ ],
  "traces":     [ /* 5.8 technical traces */ ],
  "inventory":  [ /* 5.9 entry points */ ],
  "generatedAt": "ISO-8601",
  "generator":   "flow-diag 1.0.0 via claude-code"
}
```

All ids: `^[a-z0-9][a-z0-9_-]{0,63}$`, unique within their collection, **stable across runs**.

### 5.2 `actors`

| Field | Req | Notes |
|---|---|---|
| `id`, `name` | yes | e.g. `learner`, "Learner" |
| `kind` | yes | `person` · `system` (cron, scheduler) · `external` (a third party that calls in, e.g. Stripe webhooks) |
| `summary` | yes | Who they are, in one line |

### 5.3 `containers` (architecture L1: things that are deployed or run)

| Field | Req | Notes |
|---|---|---|
| `id`, `name` | yes | "Django API", "Celery worker (io)", "Postgres" |
| `kind` | yes | `frontend` · `service` · `worker` · `scheduler` · `realtime` · `database` · `cache` · `queue` · `storage` · `external` |
| `tech` | no | "Django 5 · DRF · ASGI" |
| `runtime` | no | "AWS ECS", "Railway", "Vercel", "SaaS" |
| `summary` | yes | Responsibility |
| `paths` | no | Code location(s) |
| `external` | no | `true` for third-party systems (Stripe, SES). Drawn outside the system boundary |

### 5.4 `domains` (architecture L2: business areas)

| Field | Req | Notes |
|---|---|---|
| `id`, `name`, `summary` | yes | "Billing" |
| `containers` | yes | Container ids this domain's code runs in (usually the API + workers) |
| `owner` | no | Team |

Rule: **7–15 domains** for a typical app. More than 20 needs `--force` (see 6.3).

### 5.5 `modules` (architecture L3: code units inside a domain)

| Field | Req | Notes |
|---|---|---|
| `id`, `name`, `summary` | yes | |
| `domain` | yes | Domain id (required: no ungrouped modules) |
| `container` | yes | Container id it runs in |
| `kind` | no | `app` · `package` · `service` · `library` |
| `paths` | no | Up to 20 |
| `components` | no | Optional L4 list: `[{name, kind: view\|service\|model\|task\|consumer\|component\|hook, code}]` |

### 5.6 `edges` (optional; mostly **derived**)

The viewer derives edges from trace steps. Explicit edges are only for links no trace uses (for example "API → SigNoz telemetry").

| Field | Req | Notes |
|---|---|---|
| `from`, `to` | yes | Any actor, container, domain or module id |
| `kind` | yes | See the edge kinds in 5.10 |
| `label` | no | "OTLP traces" |

### 5.7 `processes` (business flows)

| Field | Req | Notes |
|---|---|---|
| `id`, `name` | yes | Business wording: "Learner subscribes to a plan" |
| `area` | yes | Domain id or business area label |
| `actor` | yes | Actor id who starts it |
| `trigger` | yes | `{ "kind": "user-action\|schedule\|webhook\|event\|command", "description": "Learner clicks Subscribe on a plan" }` |
| `outcome` | yes | Business end state: "Learner has an active subscription and access to the tier's courses" |
| `summary` | no | One line |
| `nodes` | yes | 2–40 business nodes (below) |
| `traces` | no | Trace ids that implement this process |
| `rules` | no | Business rules in plain words: "A coupon applies to the first invoice only" |

**Process node:**

| Field | Req | Notes |
|---|---|---|
| `id` | yes | Unique within the process |
| `type` | yes | `start` · `step` · `decision` · `wait` · `end` · `failure` |
| `label` | yes | Plain business language, **no class or function names**. Validation rejects text that looks like `CamelCase.method` or `snake_case()` |
| `actor` | no | Lane: who performs it (actor id, or `system`) |
| `next` | yes* | For `step`/`start`/`wait`: `["node-id"]`. For `decision`: `[{ "when": "Payment succeeds", "to": "n5" }, { "when": "Payment fails", "to": "n9" }]`. Not allowed on `end`/`failure` |
| `implementedBy` | no | `[{ "trace": "trace-id", "steps": [1,2,3] }]`: the technical steps that carry it out |
| `sla` | no | "within 5 minutes", "daily at 02:00 UTC" |

### 5.8 `traces` (technical traces)

| Field | Req | Notes |
|---|---|---|
| `id`, `name` | yes | "Stripe Checkout session create + return" |
| `area` | yes | Domain id |
| `entry` | yes | The inventory entry that starts it: `{ "kind": "endpoint", "name": "POST /api/v1/billing/checkout/" }` |
| `covers` | yes | Inventory entries this trace covers (for coverage) |
| `steps` | yes | 2–60 steps (below) |

**Trace step:**

| Field | Req | Notes |
|---|---|---|
| `from`, `to` | yes | Ids of actors, containers or modules. `from == to` is allowed for an internal hop (shown as a self-call) |
| `kind` | yes | Edge kind (5.10) |
| `async` | yes | `true` if the caller does not wait (queue, on_commit, webhook later) |
| `label` | yes | What crosses the arrow: "POST /api/v1/billing/checkout/", "send_welcome_email task", "checkout.session.completed" |
| `action` | yes | What `to` does, naming the real function, class or component |
| `code` | no | Up to 10 `path[:line[-end]]` references **that the agent actually read** |
| `confidence` | yes | `verified` (code read) · `likely` (inferred; `code` must be empty) |
| `condition` | no | "only when mode=payment" |
| `returns` | no | What comes back: "302 redirect to Stripe" (drawn as a return arrow) |

### 5.9 `inventory`

Same as v1 (`kind`, `name`, `area`, `code`), plus:

| Field | Notes |
|---|---|
| `traces` | Replaces `flows`: ids of the traces that cover it |
| `container` / `module` | Where it lives, so the inventory can be shown per box |
| `ignored` | `{ "reason": "health check" }`: counts as covered without a trace (replaces the fake "Platform and health" journey) |

### 5.10 Edge kinds (used everywhere)

| Kind | Meaning | Line style |
|---|---|---|
| `http` | Sync request/response (REST, GraphQL) | solid, filled arrow |
| `ws` | Websocket / realtime push | double line |
| `queue` | Enqueue a job / message (Celery, SQS, Kafka) | dashed |
| `event` | In-process event or signal, `on_commit` hook | dash-dot |
| `webhook` | A third party calls us | dotted, from outside the boundary |
| `db` | Read/write to a database | solid, cylinder end |
| `cache` | Cache read/write | thin solid |
| `storage` | Object storage | thin solid |
| `call` | In-process function call between modules | thin solid |
| `email` / `sms` / `push` | Outbound messaging via a provider | solid, envelope icon |
| `return` | Response back to the caller | thin dashed, open arrow |

### 5.11 Validation rules (enforced by the tools)

- Every `module.domain` and `module.container` exists. Every trace step's `from`/`to` exists.
- A process graph is connected: exactly one `start`, at least one `end`, no dangling `next`, and every decision has 2 or more labelled branches.
- Process labels contain no code identifiers (heuristic regex; it rejects with a fix hint).
- `confidence: likely` ⇒ `code` empty. `confidence: verified` ⇒ at least one `code` reference.
- `implementedBy.steps` indexes exist in the named trace.
- Limits: 30 containers, 40 domains, 300 modules, 500 traces, 300 processes, 5000 inventory entries.
- Error messages **say how to fix it**, e.g. `module "locations" has no domain; nearest by path: "identity" (apps/users), "platform" (apps/core)`.

---

## 6. MCP tools v2

Every tool takes optional `project_dir`. All writes validate and either fully apply or fully reject.

| Tool | Purpose |
|---|---|
| `get_status` | Replaces `get_coverage`. Returns which phase is complete (context / containers / domains / modules / inventory / traces / processes), coverage per area, uncovered entries (paged), processes without traces, traces without processes, and stale code references |
| `get_map` | Read the map or a slice (`{ section, ids }`) |
| `save_architecture` | Upsert actors, containers, domains, modules and explicit edges (any subset). Merges by id |
| `save_inventory` | Upsert inventory entries for one area at a time |
| `save_trace` | Upsert one trace. Updates `inventory.traces` from `covers` |
| `save_process` | Upsert one business process. Validates the graph and `implementedBy` |
| `ignore_entries` | Mark inventory entries as ignored, with a reason |
| `delete` | Remove ids (refuses if still referenced, unless `cascade: true`) |
| `check_refs` | Verify that every `code` path and line still exists, and return the stale ones |
| `open_map` | Open the viewer at `{ view: "architecture"\|"process"\|"trace", id, level }` |
| `export` | `{ format: "mermaid"\|"svg"\|"png"\|"markdown", target }` writes to `.flow-diag/export/` |

### 6.1 Phase gates

- `save_trace` is rejected until at least 1 actor, 2 containers and 1 domain exist.
- `save_process` is rejected until at least one trace exists in its area.

This forces the right order: context → containers → domains → traces → processes.

### 6.2 Size guards

`save_architecture` rejects:

- more than 15 modules without a domain (impossible by schema, but it gives a clear message)
- more than 20 domains

unless `force: true` is passed with a `reason`.

### 6.3 Responses

Each write returns:

- what changed (`added`, `updated`)
- remaining work (`next: "12 endpoints in Billing are uncovered"`)
- warnings (`"trace billing-checkout has 0 verified steps"`)

---

## 7. Agent skill v2 (how the map gets written)

Replace `skills/map/SKILL.md` with these phases. The agent works through them without asking permission between phases.

### Phase 0: Resume

Call `get_status`. Continue from the first incomplete phase. Keep ids stable.

### Phase 1: Context (L0)

Read the README, CLAUDE.md/AGENTS.md and docs/, plus env/config files (settings, `docker-compose`, Dockerfiles, `railway.json`, `vercel.json`, Terraform, CI deploy workflows). Save:

- **actors**: every kind of human user (roles), schedulers, and third parties that call in
- **external containers**: every third-party service the code calls (search SDK imports and env var names: `STRIPE_`, `AWS_`, `SENTRY_`, `OPENAI_`, …)

### Phase 2: Containers (L1)

Find every deployable or runnable unit:

- frontends
- API servers
- worker processes **per queue**
- schedulers (beat/cron)
- realtime servers
- databases, caches, brokers and storage

Sources: Dockerfiles, compose services, Procfiles, deploy scripts, settings (`CELERY_BROKER_URL`, `CHANNEL_LAYERS`, `DATABASES`). Save them with `runtime` where known.

### Phase 3: Domains (L2)

Group the code into **7–15 business domains**, using developer vocabulary.

- One Django app / NestJS module / package is **not** automatically one domain. Merge closely related apps. For example, `users` + `rbac` + `locations` → "Identity & Access"; `subscriptions` + `products` + `bundles` → "Billing & Catalogue".
- Record the merge reasoning in the domain `summary`.

### Phase 4: Modules (L3)

For each domain, one module per real app or package, with `domain`, `container` and `paths`. Optional `components` for the key views, services, models and tasks.

### Phase 5: Inventory

Same sweep as v1 (pages, endpoints, tasks, schedules, webhooks, consumers, commands, signals), each with `area`, `code`, `container` and `module`.

Generate it from the framework's own registry where possible, not with regexes:

- Django: `get_resolver()`
- Celery: `app.tasks` and `beat_schedule`
- Next.js: the `app/` tree
- Express: router stack

Mark health and debug routes with `ignore_entries`.

### Phase 6: Technical traces

For every uncovered entry, trace from the trigger to the final effect. Each step is one hop between **two named boxes**, with a `kind`.

- An async hand-off (enqueue, on_commit, webhook later) MUST be its own step with `async: true`.
- Include `returns` for request/response hops.
- Only cite lines you read. Otherwise `confidence: likely` with no `code`.

### Phase 7: Business processes

For each user-meaningful outcome, write a process in **business language**: actor lanes, steps, decisions with labelled branches, failure paths and an end state.

- Link each step to the trace steps that implement it (`implementedBy`).
- A process often spans several traces. For example, "Learner subscribes" = the checkout trace + the Stripe webhook trace + the welcome-email task trace.
- Write 1 process per real business capability, not 1 per endpoint. Typical apps have 30–80 processes.
- CRUD-only screens ("Admin manages locations") can share one generic "Manage reference data" process.

### Phase 8: Check and show

- Run `check_refs`.
- Call `open_map` with `view: "architecture", level: 1` (or the most important process).
- Report coverage per area, the process count, `likely` steps, and anything that could not be confirmed.

### Writing rules (include verbatim in the skill)

- Never invent endpoints, functions, files, services or business rules.
- Process labels: no code names. Trace actions: always code names.
- Prefer framework registries over grep for the inventory.
- If a phase would exceed a size guard, regroup instead of forcing.

---

## 8. Viewer specification

### 8.1 Layout of the screen

```
┌──────────────────────────────────────────────────────────────────────────────────────┐
│ flow-diag  [Project ▾]   Architecture | Processes | Traces | Inventory   🔍 search…  │
├───────────────┬──────────────────────────────────────────────────┬───────────────────┤
│ NAV TREE      │  Breadcrumb: Shop › Containers › Billing         │ INSPECTOR         │
│ (per tab)     │                                                  │ selected item:    │
│               │              CANVAS (current view)               │ summary, code,    │
│ filters       │                                                  │ used by, links    │
│               │                                                  │ to other views    │
│               │  [legend]                      [– 100% + ⤢] [⇩]  │                   │
└───────────────┴──────────────────────────────────────────────────┴───────────────────┘
```

- The top tabs switch the **view type**. The URL holds all state (`?view=process&id=…&node=…`) so any screen can be shared as a link.
- **Global search** (`/`) matches processes, traces, modules, endpoint paths, task names, file paths and model names. Results are grouped by type, and Enter jumps to the result.
- The **legend** is always visible on the canvas: box types, line kinds and colours.
- **Export** button (⇩): current view as SVG, PNG or Mermaid.

### 8.2 Architecture tab

**Levels**

| Level | Shows | Boundary |
|---|---|---|
| L0 Context | Actors → [the system as one box] ↔ external systems | System boundary box |
| L1 Containers | Actors, every container, external systems; edges merged per pair | System boundary; optional runtime groups (AWS, Vercel) |
| L2 Domains | Domains as boxes inside their containers; edges = merged cross-domain trace hops | Container boxes as groups |
| L3 Modules | Modules of one domain + neighbouring domains collapsed as single boxes | Domain box |
| L4 Components | Optional: components of one module | Module box |

**Behaviour**

- Opens at **L1 with fit-to-screen**. Minimum rendered font is 12px. If it doesn't fit, collapse to L2 groups rather than shrinking text.
- **Double-click** a box to drill down one level. Use the breadcrumb or Backspace to go up.
- **Edges**: only between boxes visible at the current level, **merged per pair and kind**. Thickness = number of traces using them (log scale). Label = `kind · N` (e.g. "queue · 23").
- **Selecting a box**: the box, its neighbours and their edges stay at full opacity, everything else drops to 15%, and edge labels appear. The inspector lists inbound and outbound edges grouped by kind, then "Processes that touch this" and "Entry points here" (from the inventory).
- **Hover an edge**: a tooltip lists the traces and processes that use it. Clicking it pins that list in the inspector.
- **Containers** are coloured by `kind`, with icons (database cylinder, queue, browser, gear for workers, cloud for external).
- The system boundary is a labelled rectangle. External systems sit outside it.

### 8.3 Processes tab (business flow)

**Nav tree:** processes grouped by area, filterable by actor and trigger kind. Each row shows the actor icon, the name and the number of steps.

**Canvas:** swimlane flowchart.

- One horizontal lane per actor (plus a "System" lane), left to right in time.
- Node shapes:
  - start: circle
  - step: rounded rectangle
  - decision: diamond, with labelled branches
  - wait: hourglass/clock
  - end: bold circle
  - failure: red-bordered end
- The happy path is drawn straight. Branches go below.
- The header shows **Trigger → Outcome** and the business rules list.

**Interaction**

- Click a step: the inspector shows its plain description plus "**How it works**". That opens the implementing trace with those steps highlighted.
- Play: steps through the nodes along the happy path. A branch picker lets you follow alternatives.

### 8.4 Traces tab (technical sequence)

**Canvas:** UML-style sequence diagram.

- Lifelines are the `from`/`to` participants in order of first appearance, with a header icon by kind.
- Arrows are drawn by `kind` (5.10), labelled with `label`. `returns` are drawn as return arrows.
- `async` steps start a new activation and show a break marker (`⋯ later ⋯`) before the receiver acts.
- `from == to` is drawn as a self-call loop.
- `condition` appears as a guard label `[only when …]`. Consecutive conditional steps can be wrapped in an `opt` frame.
- `likely` steps are drawn with a hatched arrow and a "likely" badge.

**Side panel:** a mini L1 architecture map with this trace's path highlighted (numbered edges).

**Inspector:** for the selected step, `action`, `code` (click to open in the editor or the repo URL), `confidence`, and the business step(s) it implements.

**Keys:** ← → step, Space play, `A` show on architecture, `P` show business process.

### 8.5 Inventory tab

A table of every entry with columns:

`kind · name · area · container · module · traces · status (covered / uncovered / ignored / stale)`

- Sortable and filterable, with a free-text filter.
- Clicking a row opens its trace.
- The top bar shows coverage per area as small progress bars. This replaces the overlapping sidebar bar.

### 8.6 Visual design rules

- One accent colour per container kind, used consistently across all views. Colour-blind safe palette; never colour alone (also use icon and line style).
- Light and dark themes.
- Readable defaults: 12–14px labels, 1.5px lines, 8px node corner radius.
- Animations ≤ 250ms and respect `prefers-reduced-motion`.
- Keyboard: every action is reachable. Focus rings are visible. Canvas nodes are focusable with Tab and announce `name, kind, N connections`.

### 8.7 Performance targets

- First render < 1s for 50 containers / 300 modules / 500 traces.
- Layout runs in a Web Worker. Results are cached by a hash of the visible graph.
- Level changes animate from the cached layout. No re-layout of unchanged groups.

---

## 9. Layout and rendering engines

| Need | Use | Why |
|---|---|---|
| Architecture L0–L4 | **ELK** (`elkjs`, layered algorithm, `hierarchyHandling: INCLUDE_CHILDREN`) | Compound/group nodes, edge routing, crossing minimisation, deterministic for the same input. Direction top→bottom in tiers: actors → frontends → services/realtime → workers/schedulers → data → external |
| Business processes | ELK layered **left→right** with lanes as partitions (`elk.partitioning`) | Swimlanes with deterministic ordering |
| Sequence diagrams | **Custom SVG renderer** (simple: columns + rows) | Sequence layout is trivial and needs exact control; a general graph layout is the wrong tool |
| Canvas | React + SVG (keep). Consider `@xyflow/react` only for pan/zoom/selection plumbing, with ELK positions | Keeps the bundle small; ELK does the hard part |

**Determinism:** sort inputs by id before layout and pass ELK a fixed `randomSeed`. The same map must give the same picture.

**Never** let the agent supply coordinates (keep the v1 principle).

---

## 10. Export, stale check, diff

### 10.1 Export (`export` tool + viewer button)

- **Mermaid**:
  - `C4Context` / `C4Container` for L0/L1
  - `flowchart LR` with subgraph lanes for processes
  - `sequenceDiagram` for traces

  These paste straight into GitHub Markdown and pull requests.
- **SVG / PNG**: the current view, as rendered.
- **Markdown architecture doc**, written to `.flow-diag/export/ARCHITECTURE.md`:
  - system overview
  - L1 diagram (Mermaid)
  - one section per domain: summary, modules, entry points, processes, each process diagram plus its trace diagrams

### 10.2 Stale check (`check_refs` + viewer badge)

For every `code` reference, check that the file exists and the line is within the file length. When a symbol name is known (from the action text), check that it is still near that line (within ±30 lines) and suggest the new line.

The viewer shows a "⚠ 7 stale references" badge that links to a filtered inventory/trace list.

### 10.3 Map diff

`flow-diag diff <old.json> <new.json>` (CLI), plus a viewer "Compare with…" option.

- Lists added, removed and changed containers, domains, modules, processes, traces and edges.
- Architecture view: new items in green, removed items as grey ghosts.
- Useful in pull request review: commit `map.json` and see how a change altered the architecture.

---

## 11. Migrating from v1

`flow-diag migrate` (also run automatically by tools on read):

| v1 | v2 |
|---|---|
| `module.layer = frontend` | `container` of kind `frontend` |
| `module.layer = core` | `container` (database, cache, queue, realtime, worker) when `tech` matches; otherwise a module in domain "Platform" |
| `module.layer = external` | `container` with `external: true` |
| `module.layer = feature` | `module` in domain "Ungrouped" (the viewer prompts the agent to regroup) |
| `flow` | `trace`. `steps[i].module` → `to`; `from` = previous step's `to` (first step: from the `actor` inferred from the first module's kind); `kind: "call"`, `async: false`, `confidence` from the "likely" text |
| `inventory.flows` | `inventory.traces` |
| — | `processes: []`. `get_status` reports Phase 7 as incomplete so the next agent run writes them |

The migration is lossless for v1 data and **flags** what needs agent work (domains, edge kinds, processes) instead of guessing.

---

## 12. Build plan with acceptance criteria

Each phase can ship on its own. Backend/schema before UI.

### Phase A: Schema v2 + validation + migration

- Zod schemas for section 5; the validation rules from 5.11 with fix-hint errors; `migrate` from v1.
- **Accept:**
  - A real v1 map (51 modules / 200 flows / 823 inventory) migrates without data loss.
  - Invalid samples (dangling `next`, code-name in a process label, `likely` with code, unknown `from`) each fail with a specific message.
  - Unit tests cover every rule.

### Phase B: MCP tools v2 + phase gates

- The tools from section 6, merge-by-id upserts, `get_status`, size guards, `check_refs`.
- **Accept:**
  - Phase gates reject an out-of-order `save_trace` / `save_process`.
  - `get_status` on a migrated map reports "domains: needs regrouping, processes: 0/…".
  - A round-trip save → get_map is byte-stable.

### Phase C: Skill v2

- Rewrite `skills/map/SKILL.md` per section 7. Add worked examples for a Django + Celery app and a Next.js + Express app.
- **Accept:** on a real reference repo, a fresh agent run produces:
  - 8–15 domains
  - containers that include separate Celery worker(s), beat, Channels, Postgres, Redis and S3
  - 100% inventory coverage
  - at least 40 processes, each with ≥1 `implementedBy` link

### Phase D: Architecture view (L0–L3)

- ELK layout in a worker, merged edges, drill-down, breadcrumb, select-to-focus, legend, readable fit.
- **Accept:**
  - L1 for the reference repo shows ≤ 20 boxes, no edge crossings through boxes, and labels ≥ 12px at fit.
  - Selecting "Django API" dims non-neighbours.
  - Double-click "Billing" shows its modules.

### Phase E: Traces view (sequence diagrams)

- Custom renderer, edge-kind styling, async breaks, returns, self-calls, guards, likely-hatching, mini-map highlight.
- **Accept:** the "Stripe webhook" trace renders with Stripe outside the boundary, a dotted webhook arrow in, an async break before the notification step, and code links that open in the editor.

### Phase F: Processes view (business flow)

- Swimlane flowchart, decisions with branches, failure ends, play with branch picker, links to traces.
- **Accept:** "Learner subscribes to a plan" shows Learner / System / Stripe lanes, a "Payment succeeds?" decision with both branches, and clicking "Activate subscription" opens the webhook trace at the right steps.

### Phase G: Cross-view links + global search + inventory tab

- `implementedBy` navigation in both directions, edge → processes list, search across all entity types, inventory table with filters.
- **Accept:**
  - Searching `/api/v1/billing/checkout/` lands on its trace.
  - From that trace, `P` opens the business process and `A` highlights the L1 path.

### Phase H: Export, stale check, diff

- Mermaid / SVG / PNG / Markdown export, the stale badge, `flow-diag diff`.
- **Accept:**
  - The exported Mermaid renders on GitHub without edits.
  - Renaming a file in the target repo produces a stale badge with the right count.

### Phase I: Polish

- Themes, a11y pass, performance targets from 8.7, empty states, error states (invalid map → readable error list with a "copy for agent" button).
- **Accept:**
  - Lighthouse a11y ≥ 95.
  - First render < 1s on the reference map.

### Quick fixes (can ship in v0.2.x now)

- The coverage bar overlaps the "JOURNEYS" heading in the sidebar.
- External band overflow when external modules > 6.
- Default zoom: fit with a 12px minimum label size instead of 42%.
- Select-to-focus (dim non-neighbours) on the existing canvas.

---

## 13. Test plan

| Area | Tests |
|---|---|
| Schema | One unit test per validation rule (5.11); migration golden test using a real v1 map (kept outside the repo) |
| Tools | Phase gates, merge-by-id idempotency, size guards, `check_refs` with moved/deleted files |
| Layout | Determinism: same input → identical coordinates (snapshot); no node overlap; L1 with 30 containers finishes < 300ms in a worker |
| Sequence renderer | Snapshot SVG for a trace with http, queue (async), webhook, self-call, return, guard and likely steps |
| Process renderer | Snapshot for linear, single-decision, nested-decision and multi-lane processes |
| Viewer E2E (Playwright) | Open → L1 visible and readable; drill down; select-to-focus; search jump; process → trace → architecture navigation; export downloads; URL state round-trip |
| Skill (eval) | Run the skill on 2–3 sample repos (Django+Celery, Next.js+Express, NestJS) and score: domain count in range, containers detected, coverage 100%, ≥ 1 process per area, zero process labels with code names |

---

## 14. Worked example: one process in all three views

Modelled on a real Django + Next.js map; names are changed.

### 14.1 Architecture (L1 excerpt)

```
 [Learner] ──https──▶ [Web app · Next.js   ] ──http──▶ [Django API · DRF/ASGI] ──db──▶ [Postgres]
                                                         │   ▲                 └─cache/queue─▶ [Redis]
                                                  http   │   │ webhook                          │ queue
                                                         ▼   │                                  ▼
                                                     [Stripe] (external)            [Celery worker] ──email──▶ [AWS SES]
```

### 14.2 Business process: "Learner subscribes to a plan"

- **Actor:** Learner
- **Trigger:** clicks Subscribe on a plan
- **Outcome:** active subscription, tier access granted, welcome email sent

```
Learner │ (start)→ Chooses a plan → Pays on Stripe's page ─────────────────────────────┐
System  │                         Creates a payment page         ◇ Payment succeeds?  │
        │                                                        ├─ yes → Activates subscription → Grants tier access → Sends welcome email → (end)
        │                                                        └─ no  → Shows "payment failed", plan unchanged → (failure end)
Stripe  │                                     Takes payment ─────┘  Confirms payment (webhook)
```

**Rule:** the webhook and the return page may both confirm, and activation must happen once.

### 14.3 Technical traces implementing it

**Trace `billing-learner-subscribe`** (checkout start + return)

| # | from → to | kind | label | action | code |
|---|---|---|---|---|---|
| 1 | learner → web | http | click Subscribe | `PricingPage` / `useCheckout` | `web/src/components/billing/pricing-page.tsx:64` |
| 2 | web → subscriptions | http | `POST /api/v1/billing/checkout/` | `CheckoutView` → `create_checkout_session` | `api/apps/subscriptions/views.py:126` |
| 3 | subscriptions → stripe | http | `checkout.sessions.create` | create the session for the tier price; returns the session URL | `api/apps/subscriptions/services/checkout.py:152` |
| 4 | subscriptions → postgres | db | `Subscription` | on return, `sync_from_session` → `sync_subscription` | `api/apps/subscriptions/services/checkout.py:264` |

**Trace `billing-stripe-webhook`**

| # | from → to | kind | async | label | action | code |
|---|---|---|---|---|---|---|
| 1 | stripe → subscriptions | webhook | yes | `POST /api/v1/stripe/webhook/` | `StripeWebhookView.post` verifies the signature, records `StripeEvent`, skips replays | `api/apps/subscriptions/webhooks.py:57` |
| 2 | subscriptions → subscriptions | call | no | `dispatch_event` | routes `checkout.session.completed` → `handle_checkout_completed` | `…/services/events.py:152` |
| 3 | subscriptions → stripe | http | no | `subscriptions.retrieve` | re-reads the subscription instead of trusting the payload | `…/services/events.py:314` |
| 4 | subscriptions → postgres | db | no | `Subscription`, `Payment` | `sync_subscription` | `…/services/sync.py:151` |
| 5 | subscriptions → notifications | event | yes | `send_welcome` (on commit) | emits the welcome / payment-succeeded notification | `…/services/sync.py:754` |

**Links:**

- Process step "Creates a payment page" → `billing-learner-subscribe` steps 2–3.
- "Activates subscription" → `billing-stripe-webhook` steps 1–4.
- "Sends welcome email" → webhook step 5 + the notifications email task trace.

In the viewer, every arrow in these traces lights up its L1 edge (FE→API http, API→Stripe http, Stripe→API webhook, API→Postgres db, API→Redis→Celery queue→SES email).

---

## 15. Non-goals

- Live runtime tracing (OpenTelemetry ingestion). The map is a static, agent-written model. A later version could overlay trace counts from an APM.
- Editing diagrams by hand in the viewer. The agent and `map.json` are the source of truth.
- Infra-as-code generation.
- Multi-repo maps in v1.0 (design the ids so that `repo:` prefixes can be added later).

---

## 16. Final acceptance test

Give the rebuilt plugin to an engineer who has never seen the codebase. With only the viewer, no code, within **60 seconds each**, they MUST be able to:

1. **Architecture:** name every deployable part and say how the browser reaches the database, and where background jobs run.
2. **Business:** open "Learner subscribes to a plan" and explain, in business words, the happy path and what happens if payment fails.
3. **Technical:** from that process, open the trace and say which step is asynchronous and which file handles the Stripe webhook.
4. **Navigation:** find the journey for a given endpoint path by search.

v0.2.0 passes none of these. v1.0 ships when all four pass on two different real codebases.

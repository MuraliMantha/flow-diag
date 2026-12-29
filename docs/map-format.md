# Map format (v2)

A map lives at `<project>/.flow-diag/map.json`. Agents write it through the MCP tools, which validate every write and reject it whole if anything is wrong. You can also edit it by hand and check it with `flow-diag validate`.

A map describes one project in three linked views:

- **Architecture**: `actors`, `containers` (level 1), `domains` (level 2), `modules` (level 3) and optional `edges`.
- **Technical traces** (`traces`): hop-by-hop sequences between architecture boxes, with code references.
- **Business processes** (`processes`): flows in business language whose steps link to trace steps.

The `inventory` lists every entry point in the code; coverage is measured against it.

A complete example is [examples/shop/.flow-diag/map.json](../examples/shop/.flow-diag/map.json).

```json
{
  "schemaVersion": 2,
  "project": { "name": "Example Shop", "description": "Optional one-liner.", "repoUrl": "https://…" },
  "actors": [],
  "containers": [],
  "domains": [],
  "modules": [],
  "edges": [],
  "inventory": [],
  "traces": [],
  "processes": [],
  "generatedAt": "2026-12-04T10:00:00.000Z",
  "generator": "flow-diag 1.0.0 via claude-code"
}
```

Every collection may be left out and defaults to empty. `generatedAt` and `generator` are filled in by flow-diag when it saves. Saving an unchanged map does not touch the file, so it stays byte-for-byte stable in git.

`checked` is optional and also written by flow-diag: the commit the map was last checked against, per git repository (`"."` is the project folder), and the code paths checked since then.

```json
"checked": { "at": "2026-12-04T10:00:00.000Z", "commits": { ".": "<commit>" } }
```

## Ids

Ids are 1–64 characters: lowercase letters, digits, `-` and `_`, starting with a letter or digit. An id is unique across actors, containers, domains and modules together, so any box can be named by its id alone. Keep ids stable across runs; rename by changing `name`.

## Architecture

### `actors`

Who or what starts things.

| Field | Required | Notes |
| --- | --- | --- |
| `id`, `name` | yes | |
| `kind` | yes | `person` (a human role), `system` (a scheduler or cron), `external` (a third party that calls in, such as webhooks). |
| `summary` | yes | One line. |

### `containers` (level 1)

Things that are deployed or run.

| Field | Required | Notes |
| --- | --- | --- |
| `id`, `name` | yes | e.g. `Django API`, `Celery worker (io)`, `Postgres`. |
| `kind` | yes | `frontend`, `service`, `worker`, `scheduler`, `realtime`, `database`, `cache`, `queue`, `storage` or `external`. |
| `tech` | no | e.g. `Django 5 · DRF`. |
| `runtime` | no | Where it runs: `AWS ECS`, `Vercel`, `SaaS`… |
| `summary` | yes | |
| `paths` | no | Up to 20 code locations. |
| `external` | no | True for third-party systems; implied by kind `external`. |

### `domains` (level 2)

Business areas, 7–15 for a typical app. More than 20 is refused unless the agent passes `force` with a reason.

| Field | Required | Notes |
| --- | --- | --- |
| `id`, `name` | yes | |
| `summary` | yes | What it covers, and why its modules were grouped together. |
| `containers` | yes | Ids of the containers its code runs in. |
| `owner` | no | Team. |

### `modules` (level 3)

Code units inside a domain: usually one per app or package.

| Field | Required | Notes |
| --- | --- | --- |
| `id`, `name`, `summary` | yes | |
| `domain` | yes | Domain id. |
| `container` | yes | Container id it runs in. |
| `kind` | no | `app`, `package`, `service` or `library`. |
| `tech` | no | e.g. `Django app`, `NestJS module`. |
| `paths` | no | Up to 20 code locations. |
| `components` | no | Up to 60 key parts: `{ name, kind, code? }`, kind `view`, `service`, `model`, `task`, `consumer`, `component` or `hook`. |

### `edges`

Optional. Most links are derived from the traces; add an edge only for a link no trace shows (API → telemetry). `{ from, to, kind, label? }`, where `from` and `to` are any box ids and `kind` is an edge kind (below). Edges are keyed by `from` + `to` + `kind`.

## `inventory`

Everything in the code a trace can start from.

| Field | Required | Notes |
| --- | --- | --- |
| `kind` | yes | `page`, `endpoint`, `task`, `schedule`, `webhook`, `consumer`, `command`, `signal` or `other`. |
| `name` | yes | How developers refer to it, e.g. `POST /api/v1/billing/checkout/`. `kind` + `name` (case-insensitive) is unique. |
| `area` | no | Domain id (preferred) or area label. Coverage is reported per area. |
| `code`, `container`, `module` | no | Where it is defined and runs. |
| `ignored` | no | `{ "reason": "health check" }`. Counts as covered without a trace. |

An entry is covered when a trace lists it in `entry` or `covers`, or when it is ignored.

## `traces`

| Field | Required | Notes |
| --- | --- | --- |
| `id`, `name` | yes | |
| `area` | yes | Domain id (preferred) or area label. |
| `entry` | no | `{ kind, name }` of the inventory entry that starts the trace. |
| `covers` | no | `{ kind, name }` of every inventory entry the trace covers. |
| `steps` | yes | 2–60 hops, in order. |

Each step is one hop between two boxes:

| Field | Required | Notes |
| --- | --- | --- |
| `from`, `to` | yes | Actor, container or module ids. `from == to` is an internal hop. |
| `kind` | yes | An edge kind (below). |
| `async` | yes | True when the caller does not wait: a queue, `on_commit`, a webhook that arrives later. |
| `label` | yes | What crosses the arrow: `POST /api/orders`, `send_receipt task`. |
| `action` | yes | What `to` does, naming the real function, class or component. |
| `code` | no | Up to 10 references `path`, `path:line` or `path:start-end`, relative to the project root. |
| `confidence` | yes | `verified`: the agent read the code (needs `code`). `likely`: inferred (no `code`). |
| `condition` | no | e.g. `only on a cache miss`. |
| `returns` | no | What comes back: `201 + order id`, `302 to Stripe`. |
| `plain` | no | The step for readers who do not code (see **Plain words**). |

## `processes`

Business flows. Labels are plain business language: flow-diag rejects class names, function calls, `snake_case` identifiers and file paths in them.

| Field | Required | Notes |
| --- | --- | --- |
| `id`, `name` | yes | `Learner subscribes to a plan`. |
| `area` | yes | Needs at least one trace in the same area. |
| `actor` | yes | Actor id who starts it. |
| `trigger` | yes | `{ kind, description }`, kind `user-action`, `schedule`, `webhook`, `event` or `command`. |
| `outcome` | yes | The business end state. |
| `summary` | no | |
| `nodes` | yes | 2–40 nodes (below). |
| `traces` | no | Ids of the traces it spans. Derived from `implementedBy` when saved through the tools. |
| `rules` | no | Business rules read in the code: `A refund is only possible within 14 days`. |

Each node:

| Field | Required | Notes |
| --- | --- | --- |
| `id`, `label` | yes | Ids are unique within the process. |
| `type` | yes | `start`, `step`, `decision`, `wait`, `end` or `failure`. |
| `actor` | no | The lane: an actor id or `system`. |
| `next` | depends | `start`, `step`, `wait`: `["node-id"]`. `decision`: two or more `{ "when": "Paid", "to": "node-id" }`. Not on `end` or `failure`. |
| `implementedBy` | no | `[{ "trace": "checkout", "steps": [2, 3] }]`, steps 1-based. |
| `sla` | no | e.g. `within 24 hours`. |
| `detail` | no | What happens here, in everyday words. |
| `why` | no | Why it is done, if the code or docs say so. |

A process has exactly one `start`, at least one `end`, and every node is reachable from the start.

## Edge kinds

| Kind | Meaning |
| --- | --- |
| `http` | HTTP request |
| `ws` | WebSocket message |
| `queue` | Message or job on a queue |
| `event` | In-process or bus event |
| `webhook` | Inbound or outbound webhook |
| `db` | Database read or write |
| `cache` | Cache read or write |
| `storage` | Object storage |
| `call` | In-process function call |
| `email`, `sms`, `push` | Message to a person |
| `return` | Response going back |

## Limits

| | Max |
| --- | --- |
| actors | 50 |
| containers | 30 |
| domains | 40 (more than 20 needs `force` + `reason`) |
| modules | 300 |
| edges | 500 |
| traces | 500 |
| processes | 300 |
| inventory | 5000 |
| steps per trace | 60 |
| nodes per process | 40 |

## Format v1

Maps written by flow-diag 0.x (`schemaVersion: 1`) are read and upgraded in memory automatically; the first save writes them as v2. Nothing is lost: v1 modules become containers or modules in placeholder domains (`ungrouped`, `platform`), flows become traces with every step as `call`, and inventory coverage moves onto the traces. `get_status` then lists what the agent should improve. To upgrade a file without an agent, run `flow-diag migrate` (it keeps a `.v1.json` backup).

## Plain words

Optional text for the Simple view. A map without it stays valid; the viewer then shows simple standard sentences.

| Where | Fields |
| --- | --- |
| `project` | `plain` (what the app is), `glossary` (`[{ word, meaning }]`) |
| `actors`, `containers` | `plainName` (up to 5 words), `plain` |
| `domains`, `inventory`, trace steps | `plain` |
| process nodes | `detail`, `why` |
| `processes` | `importance`: 1 core to the business, 2 normal, 3 upkeep |

A map with code names, addresses or file paths in these fields is rejected. `save_plain` also warns about jargon and long sentences.

`checked` is written by flow-diag itself: what the code looked like when each code path was last checked. Do not edit it.

## One file per journey and code path

After `flow-diag split` the same map is stored as many files. In memory, in exports and in the tools nothing changes.

```text
.flow-diag/
  map.json                    schemaVersion 3: project, actors, containers, domains, modules, edges
  journeys/<id>.json          one process
  code-paths/<id>.json        one trace, with the fingerprint from when it was last checked
  entry-points/<area>.json    the inventory of one area
  checked/<name>.json         the commit the map was last checked against
  local/                      this computer only, never in git
```

The order is fixed, and there is no save date, so the same map always gives the same files. After a merge there can be two files in `checked/`: the older one counts, and the next save tidies up. Versions before `1.0.0-rc.4` refuse a `schemaVersion` of 3 instead of reading half a map.

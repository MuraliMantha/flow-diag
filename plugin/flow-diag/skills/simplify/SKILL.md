---
name: simplify
description: Write the plain-language text of this project's flow-diag map, for readers who do not code. Fills in only what is missing, one business area at a time, and continues where it stopped. Use when the user says the map is hard to read, full of jargon or too technical, or wants to show it to clients, managers or new people.
argument-hint: "[area to write first, e.g. billing]"
allowed-tools: Read Grep Glob mcp__plugin_flow-diag_flow-diag__get_status mcp__plugin_flow-diag_flow-diag__get_map mcp__plugin_flow-diag_flow-diag__get_plain_todo mcp__plugin_flow-diag_flow-diag__save_plain mcp__plugin_flow-diag_flow-diag__explain mcp__plugin_flow-diag_flow-diag__open_map
---

# Write the map in plain words

Area requested by the user (may be empty): $ARGUMENTS

1. Call `get_plain_todo` (with `area` if one was given). It returns what has no plain text yet and the facts behind it.
2. The first answer holds the project, its parts and `importance` for all journeys. Do that part yourself, in one go, before you share areas between agents: give each kind of user about six 1s, never more than eight. Agents that write one area never set `importance`.
3. Write the texts and save them with `save_plain`, up to 60 at a time. Fix what it rejects; rewrite what it warns about.
4. Repeat until `get_plain_todo` says nothing is left. The next run continues where this one stopped, so stop whenever you must and say how much is written.
5. Report the percentage and call `open_map`.

## How to write

Write for someone who uses the app but has never seen code.

- One short sentence, at most 20 words. Who does what, and what happens next.
- Everyday words. Not: endpoint, API, payload, webhook, queue, cache, token, sync, scope, capability, database names, framework names.
- Names of outside companies people know (Stripe, Google) are fine.
- `plainName` of a part: up to 5 words that say what it is for. "Main server", "Background jobs: email".
- `detail` of a box: what happens there that the label does not say. Never repeat the label.
- `why`: only when the code, the docs or a rule gives the reason. Never guess one.
- `plain` of a code step: what this step does for the person. "The server checks that this admin may see users, then sends the list."
- `importance`: 1 for what the business lives from (sign up, pay, use the product), 3 for upkeep, 2 for the rest. Give every kind of user about six 1s.
- `label`: only to replace a label that is itself hard to read.

Say only what the map, the code or the docs say. If a fact is unclear, read the cited code first.

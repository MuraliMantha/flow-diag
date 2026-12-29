---
name: refresh
description: Bring this project's flow-diag map up to date with the code. Repairs links to code that moved, then re-reads only the code paths whose code changed since the map was last checked. Use when the user says the map is outdated, after a set of code changes, or when the viewer reports outdated links or journeys to review.
argument-hint: "[area to refresh, e.g. billing]"
allowed-tools: Read Grep Glob mcp__plugin_flow-diag_flow-diag__get_status mcp__plugin_flow-diag_flow-diag__get_map mcp__plugin_flow-diag_flow-diag__impact mcp__plugin_flow-diag_flow-diag__refresh_links mcp__plugin_flow-diag_flow-diag__save_architecture mcp__plugin_flow-diag_flow-diag__save_inventory mcp__plugin_flow-diag_flow-diag__save_trace mcp__plugin_flow-diag_flow-diag__save_process mcp__plugin_flow-diag_flow-diag__mark_checked mcp__plugin_flow-diag_flow-diag__ignore_entries mcp__plugin_flow-diag_flow-diag__check_refs mcp__plugin_flow-diag_flow-diag__spot_check mcp__plugin_flow-diag_flow-diag__get_plain_todo mcp__plugin_flow-diag_flow-diag__save_plain mcp__plugin_flow-diag_flow-diag__open_map
---

# Refresh the flow-diag map

Update only what changed. Never re-map the whole project.

Area requested by the user (may be empty): $ARGUMENTS

0. Call `get_status` and say the size first, as it gives it: "94 code paths to re-read in 5 areas". When it calls the run big and no area was given, offer to do one area, or to go on with everything. With several agents: one business area each, and only one changes what all areas share (people, running parts, business areas, modules, links).
1. Call `refresh_links`. It moves the links it is certain about and lists the rest.
2. Call `impact` with `since_map: true`. Work on the code paths and journeys under **Affected**. Skip "Possibly affected" unless the user asks. If an area was given, keep to that area.
3. For each affected code path, a few at a time:
   - `get_map` with section `traces` and its id, then read the cited code as it is now.
   - Still right? Call `mark_checked` with its id, a few at a time, so a run that stops continues from there. Only for code you actually read.
   - Changed? `save_trace` with the corrected steps and lines. Keep the id. This also marks it as checked.
   - If what happens for the user changed, update the journey too: `get_map` with section `processes`, then `save_process`. Keep its id, and check its rules against the code.
4. Fix the links `refresh_links` could not place: read the code, then save the new line, or mark the step `likely` without code if you cannot find it.
5. Look at the **Unknown** files for new entry points (routes, pages, jobs, webhooks). Add them with `save_inventory` and trace them with `save_trace`. Ignore tests, docs, styles and configuration.
6. Call `mark_checked` without ids: when nothing is left, the map counts as up to date. The code does not have to be committed.
   If `get_status` says plain words are missing for what you changed, write them with `get_plain_todo` and `save_plain`.
7. After more than about 25 code paths, call `spot_check`: 10 random steps, best judged by an agent that did not write them. Fix what is wrong and give the score.
8. Report briefly: links moved, code paths and journeys updated, how many were still right, new entry points, and anything left. If you stop early, say so: the next run continues, because checked code paths are remembered.

Never invent endpoints, functions, files or rules. Never mark code as checked that you did not read.

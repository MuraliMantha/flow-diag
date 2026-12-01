---
name: open
description: Open this project's flow-diag map in the browser, optionally at a journey or module. Use when the user asks to see, show or open the architecture map or a flow.
argument-hint: "[journey or module name]"
allowed-tools: mcp__plugin_flow-diag_flow-diag__get_map mcp__plugin_flow-diag_flow-diag__open_map
---

# Open the flow-diag map

Requested journey or module (may be empty): $ARGUMENTS

1. If a journey or module was named, call `get_map` and find the closest matching flow or module id by name.
2. Call `open_map` with that `flow_id` or `module_id`, or with neither to open the overview.
3. If there is no map yet, tell the user and suggest `/flow-diag:map` to create one.

Reply with the link `open_map` returned, in one line.

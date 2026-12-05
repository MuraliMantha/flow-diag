---
name: open
description: Open this project's flow-diag map in the browser, optionally at a business process, a technical trace, or an architecture level or box. Use when the user asks to see, show or open the architecture map, a flow, a process or a trace.
argument-hint: "[process, trace or module name]"
allowed-tools: mcp__plugin_flow-diag_flow-diag__get_map mcp__plugin_flow-diag_flow-diag__open_map
---

# Open the flow-diag map

Requested process, trace or module (may be empty): $ARGUMENTS

1. If nothing was named, call `open_map` with `view: "architecture"` and `level: 1`.
2. Otherwise call `get_map` (no section, for the summary) and find the closest match by name:
   - a business process → `open_map` with `view: "process"` and its `id`
   - a technical trace → `view: "trace"` and its `id`
   - a container, domain or module → `view: "architecture"` and its `id`
3. If there is no map yet, tell the user and suggest `/flow-diag:map` to create one.

Reply with the link `open_map` returned, in one line.

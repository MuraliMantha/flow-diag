---
name: export
description: Export this project's flow-diag map as Mermaid diagrams that render on GitHub, or as a Markdown architecture document (.flow-diag/export/ARCHITECTURE.md). Use when the user wants a diagram for a README, an issue, a pull request or a design doc, or asks to document the architecture.
argument-hint: "[markdown | process, trace or 'containers' to export one diagram]"
allowed-tools: mcp__plugin_flow-diag_flow-diag__get_map mcp__plugin_flow-diag_flow-diag__export
---

# Export the flow-diag map

Requested (may be empty): $ARGUMENTS

1. Empty, "markdown", "doc" or "document": call `export` with `format: "markdown"` and reply with the file path it wrote, in one line.
2. Otherwise export one Mermaid diagram:
   - "context" → `view: "architecture"`, `level: 0`; "containers" or "architecture" → `level: 1`; "domains" → `level: 2`
   - a business process or a technical trace: call `get_map` (no section) to find the closest match by name, then `view: "process"` or `view: "trace"` with its `id`
   Paste the returned ```mermaid block into your reply unchanged; it renders on GitHub as is.
3. If there is no map yet, tell the user and suggest `/flow-diag:map`.

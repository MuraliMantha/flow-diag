# Changelog

## 0.2.0

Map everything, not a starter set.

- `/flow-diag:map` and the `map_project` prompt now map the whole project: the agent inventories every page, endpoint, background job, schedule, webhook, consumer, command and signal, then traces journeys area by area until each is covered.
- New MCP tools: `save_inventory` (record entry points by area) and `get_coverage` (covered/total per area and what is left). `save_flow` takes `covers` to mark entries as covered. Runs resume where the last one stopped.
- Map format: optional `inventory`, optional journey `area`, up to 300 journeys.
- Viewer: journeys grouped by area (collapsible), search matches areas, coverage shown in the overview.
- `get_map` leaves the inventory out by default to keep responses small; `save_map` keeps the saved inventory when the caller leaves it out.

## 0.1.0

First release.

- Viewer: module map grouped by layer, playable request journeys, module details with code links, live updates, multi-project switcher, keyboard shortcuts, light and dark themes.
- MCP server with `get_map`, `save_map`, `save_flow`, `open_map` and the `map_project` prompt. Works with Claude Code, Codex, Cursor, VS Code and other MCP clients.
- Claude Code plugin with `/flow-diag:map` and `/flow-diag:open`.
- CLI: `serve`, `mcp`, `validate`.
- Viewer security: loopback only, Host header check against DNS rebinding, same-origin JSON-only writes, strict Content Security Policy.

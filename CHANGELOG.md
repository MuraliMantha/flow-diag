# Changelog

## 0.1.0

First release.

- Viewer: module map grouped by layer, playable request journeys, module details with code links, live updates, multi-project switcher, keyboard shortcuts, light and dark themes.
- MCP server with `get_map`, `save_map`, `save_flow`, `open_map` and the `map_project` prompt. Works with Claude Code, Codex, Cursor, VS Code and other MCP clients.
- Claude Code plugin with `/flow-diag:map` and `/flow-diag:open`.
- CLI: `serve`, `mcp`, `validate`.
- Viewer security: loopback only, Host header check against DNS rebinding, same-origin JSON-only writes, strict Content Security Policy.

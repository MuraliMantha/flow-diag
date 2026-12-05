# Connecting flow-diag to your agent

flow-diag is a standard MCP server that runs over stdio. Any client that supports MCP can use it. It is published on npm, so the command is always `npx -y flow-diag mcp` (Node.js 20 or newer).

The server needs to know which project to map. It uses, in order: the `project_dir` argument the agent passes to a tool, `FLOW_DIAG_PROJECT_DIR`, `CLAUDE_PROJECT_DIR`, then its working directory. If maps end up in the wrong folder, set `FLOW_DIAG_PROJECT_DIR` in the client config, or ask the agent to pass `project_dir`.

## Claude Code

Recommended: install the plugin, which bundles the server and the `/flow-diag:map` and `/flow-diag:open` commands.

```text
/plugin marketplace add MuraliMantha/flow-diag
/plugin install flow-diag@flow-diag
```

Without the plugin, add the server directly:

```bash
claude mcp add flow-diag -- npx -y flow-diag mcp
```

## Codex

Add to `~/.codex/config.toml`:

```toml
[mcp_servers.flow-diag]
command = "npx"
args = ["-y", "flow-diag", "mcp"]
```

Optionally add a line to the project's `AGENTS.md` so Codex reaches for it:

```markdown
To explain architecture or how a feature works, use the flow-diag MCP tools (start with get_status; it says what to do next).
```

## Cursor

Add to `.cursor/mcp.json` in the project, or to `~/.cursor/mcp.json` for all projects:

```json
{
  "mcpServers": {
    "flow-diag": {
      "command": "npx",
      "args": ["-y", "flow-diag", "mcp"]
    }
  }
}
```

## VS Code (Copilot agent mode)

Add to `.vscode/mcp.json`:

```json
{
  "servers": {
    "flow-diag": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "flow-diag", "mcp"],
      "env": { "FLOW_DIAG_PROJECT_DIR": "${workspaceFolder}" }
    }
  }
}
```

On Windows, some clients cannot start `npx` directly. Use `"command": "cmd"` with `"args": ["/c", "npx", "-y", "flow-diag", "mcp"]`.

## Any other MCP client

Run `npx -y flow-diag mcp` as a stdio server. Clients that support MCP prompts show a `map_project` prompt that maps the whole project. Otherwise ask the agent:

> Map this project with flow-diag.

The server's own instructions walk the agent through the phases: architecture, inventory, traces until every entry point is covered, then business processes. If a run stops, the next one resumes from `get_status`.

# Connecting flow-diag to your agent

flow-diag is a standard MCP server that runs over stdio. Any client that supports MCP can use it.

In the examples below, replace `/path/to/flow-diag` with where you cloned and built the repo (`npm install && npm run build`). On Windows use forward slashes, for example `C:/Users/you/flow-diag/dist/cli.js`.

The server needs to know which project to map. It uses, in order: the `project_dir` argument the agent passes to a tool, `FLOW_DIAG_PROJECT_DIR`, `CLAUDE_PROJECT_DIR`, then its working directory. If maps end up in the wrong folder, set `FLOW_DIAG_PROJECT_DIR` in the client config, or ask the agent to pass `project_dir`.

## Claude Code

Recommended: install the plugin, which bundles the server and two skills.

```text
/plugin marketplace add MuraliMantha/flow-diag
/plugin install flow-diag@flow-diag
```

Without the plugin, add the server directly:

```bash
claude mcp add flow-diag -- node /path/to/flow-diag/dist/cli.js mcp
```

## Codex

Add to `~/.codex/config.toml`:

```toml
[mcp_servers.flow-diag]
command = "node"
args = ["/path/to/flow-diag/dist/cli.js", "mcp"]
```

Optionally add a line to the project's `AGENTS.md` so Codex reaches for it:

```markdown
To explain architecture or how a feature works, use the flow-diag MCP tools (get_map, save_map, save_flow, open_map).
```

## Cursor

Add to `.cursor/mcp.json` in the project, or to `~/.cursor/mcp.json` for all projects:

```json
{
  "mcpServers": {
    "flow-diag": {
      "command": "node",
      "args": ["/path/to/flow-diag/dist/cli.js", "mcp"]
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
      "command": "node",
      "args": ["/path/to/flow-diag/dist/cli.js", "mcp"],
      "env": { "FLOW_DIAG_PROJECT_DIR": "${workspaceFolder}" }
    }
  }
}
```

## Any other MCP client

Run `node /path/to/flow-diag/dist/cli.js mcp` as a stdio server. Then ask the agent something like:

> Map this project's architecture with flow-diag, trace the main user journeys, and open the map.

Clients that support MCP prompts also show a `map_project` prompt that does the same.

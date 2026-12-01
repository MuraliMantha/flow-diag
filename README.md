# flow-diag

See how your app actually works. flow-diag shows a project as a map of its real modules (frontend apps, core infrastructure, feature modules, external services) and lets you step through request journeys, such as "customer checks out", hop by hop, with the function, the payload and the code line at each step.

Your AI coding agent (Claude Code, Codex, Cursor or any MCP client) reads the code and writes the map. flow-diag draws it in your browser, keeps it live as the agent updates it, and stores it in your repo as `.flow-diag/map.json` so the whole team can open it.

- **Module map** grouped by layer, generated from the code rather than drawn by hand.
- **Journeys** you can play, pause and step through. Each step names the module, what it does, what it passes on, and links to the code (opens in VS Code).
- **Module details**: what each module does, where its code lives, what it talks to and which journeys use it.
- **Live**: the open tab updates the moment the agent saves, and jumps to whatever the agent asks it to show.
- **Local and private**: the viewer listens on `127.0.0.1` only, makes no network calls and never sends your code anywhere. The only thing that reads your code is the agent you already use.

## Quick start

Requirements: Node.js 20 or newer.

### Claude Code

```text
/plugin marketplace add MuraliMantha/flow-diag
/plugin install flow-diag@flow-diag
```

Restart Claude Code, then in any project:

```text
/flow-diag:map                 map the whole project
/flow-diag:map billing         map or refresh one area
/flow-diag:open checkout       open the map at a journey
```

You can also just ask: "show me how the checkout flow works".

### Codex, Cursor, VS Code and other MCP clients

Clone and build once:

```bash
git clone https://github.com/MuraliMantha/flow-diag.git
cd flow-diag
npm install
npm run build
```

Then register the MCP server with your client using the absolute path to `dist/cli.js`. See [docs/clients.md](docs/clients.md) for the exact config for each client. Then ask your agent: "map this project with flow-diag".

### Just the viewer

To open a map someone committed to a repo, no AI needed:

```bash
node /path/to/flow-diag/dist/cli.js            # run inside the project folder
```

## How it works

```text
your agent ──MCP──► flow-diag mcp ──writes──► <project>/.flow-diag/map.json
                          │                              │
                          └──starts/focuses──► viewer (127.0.0.1:4319) ◄── browser
```

1. The MCP server gives the agent four tools: `get_map`, `save_map`, `save_flow` and `open_map`, plus a `map_project` prompt with mapping guidance.
2. `save_map` validates the map (unique ids, every step points at a real module) and writes it atomically. Invalid maps are rejected with precise errors so the agent can fix them.
3. `open_map` starts the viewer if it is not running (it keeps running after the agent session ends), focuses the open tab on the requested journey, or opens a new tab if none is connected.
4. One viewer serves all your projects; switch between them in the top bar.

The map format is documented in [docs/map-format.md](docs/map-format.md). Commit `.flow-diag/map.json` so teammates can explore the architecture without running an agent.

## CLI

```text
flow-diag [serve] [--port 4319] [--project <dir>] [--no-open]   start the viewer
flow-diag mcp                                                   MCP server on stdio
flow-diag validate [file]                                       check a map file
```

| Environment variable | Purpose |
| --- | --- |
| `FLOW_DIAG_PORT` | Viewer port (default `4319`). |
| `FLOW_DIAG_PROJECT_DIR` | Project root for the MCP server when the client does not start it in the project. |
| `FLOW_DIAG_HOME` | Where the list of known projects is kept (default `~/.flow-diag`). |

## Viewer shortcuts

| Key | Action |
| --- | --- |
| `←` `→` | Previous / next step |
| `Space` | Play / pause |
| `/` | Search journeys |
| `+` `-` `0` | Zoom in, zoom out, fit |
| `Esc` | Clear module selection |

Drag to pan, `Ctrl` + scroll to zoom.

## Development

```bash
npm install
npm run dev:server    # API on 127.0.0.1:4319 (tsx watch)
npm run dev:ui        # UI with hot reload on http://localhost:5319
npm run check         # typecheck, tests, build
npm run build:plugin  # rebuild and copy the runtime into plugin/flow-diag
```

Try it with the example: `node dist/cli.js --project examples/shop`.

The plugin in `plugin/flow-diag` runs a prebuilt, dependency-free bundle from `plugin/flow-diag/runtime/`, so installing it needs no `npm install`. Run `npm run build:plugin` and commit the result whenever the source changes.

## License

MIT

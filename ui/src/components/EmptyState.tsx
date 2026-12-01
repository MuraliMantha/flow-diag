import type { ReactNode } from "react";

export function EmptyState({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-card">
        <h1>{title}</h1>
        {children}
      </div>
    </div>
  );
}

export function GetStarted() {
  return (
    <>
      <p className="body">
        flow-diag shows your project's modules and walks requests through them step by step. Your AI coding agent
        reads the code and writes the map; this page draws it and updates live.
      </p>
      <h2 className="subhead">Claude Code</h2>
      <pre className="snippet">
        <code>{`/plugin marketplace add MuraliMantha/flow-diag
/plugin install flow-diag@flow-diag
/flow-diag:map`}</code>
      </pre>
      <h2 className="subhead">Codex, Cursor and other MCP clients</h2>
      <p className="body">
        Add the MCP server <code>flow-diag mcp</code> to your client, then ask: "map this project with flow-diag".
        The README has the exact config for each client.
      </p>
    </>
  );
}

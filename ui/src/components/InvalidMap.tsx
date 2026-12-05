import { useState } from "react";
import { agentFixPrompt, groupErrors } from "../../../src/shared/errors";
import { CheckIcon, CopyIcon } from "./Icons";

interface Props {
  file: string;
  errors: string[];
}

const SHOWN = 12;

/** "This map has problems": the errors grouped by item, and one button that hands them to the agent. */
export function InvalidMap({ file, errors }: Props) {
  const [copied, setCopied] = useState<"agent" | "path" | null>(null);
  const [all, setAll] = useState(false);
  const groups = groupErrors(errors);
  const shown = all ? groups : groups.slice(0, SHOWN);

  const copy = async (what: "agent" | "path") => {
    try {
      await navigator.clipboard.writeText(what === "agent" ? agentFixPrompt(file, errors) : file);
      setCopied(what);
      window.setTimeout(() => setCopied(null), 1800);
    } catch {
      setCopied(null);
    }
  };

  return (
    <div className="empty">
      <div className="empty-card invalid-card">
        <h1>This map has problems</h1>
        <p className="body">
          <code className="invalid-file">{file}</code> could not be drawn: {errors.length} problem{errors.length === 1 ? "" : "s"} in{" "}
          {groups.length} place{groups.length === 1 ? "" : "s"}. Hand them to your agent; this page updates as soon as the fixed map is saved.
        </p>
        <div className="invalid-actions">
          <button type="button" className="btn btn-primary" onClick={() => void copy("agent")}>
            {copied === "agent" ? <CheckIcon /> : <CopyIcon />}
            <span>{copied === "agent" ? "Copied" : "Copy for agent"}</span>
          </button>
          <button type="button" className="btn" onClick={() => void copy("path")}>
            {copied === "path" ? "Path copied" : "Copy file path"}
          </button>
          <span className="muted small">Paste it into Claude Code, Codex or Cursor.</span>
        </div>
        <span className="sr-only" role="status">
          {copied === "agent" ? "Instructions for the agent copied" : copied === "path" ? "File path copied" : ""}
        </span>
        <ol className="invalid-groups">
          {shown.map((g) => (
            <li key={g.key}>
              <h2 className="invalid-group-title">
                {g.title}
                {g.key !== "map" ? <code className="muted small">{g.key}</code> : null}
              </h2>
              <ul className="error-list">
                {g.items.map((it, i) => (
                  <li key={i}>
                    {it.path && it.path !== g.key ? <code className="error-path">{it.path.startsWith(g.key) ? it.path.slice(g.key.length).replace(/^\./, "") : it.path}</code> : null}
                    <span>{it.message}</span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
        {groups.length > SHOWN ? (
          <button type="button" className="link-btn" onClick={() => setAll((a) => !a)} aria-expanded={all}>
            {all ? "Show fewer" : `Show all ${groups.length} places`}
          </button>
        ) : null}
      </div>
    </div>
  );
}

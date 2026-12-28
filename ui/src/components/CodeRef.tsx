import { createContext, useContext, useEffect, useState } from "react";
import { api, type CodePreview } from "../api";
import { editorLink, parseCodeRef } from "../util";
import { CheckIcon, CopyIcon, ExternalIcon } from "./Icons";

/** The open project, so a code link can ask for its lines. */
export const ProjectId = createContext<string | null>(null);

/** A code reference with an "open in editor" link, a copy button and, where wanted, the code itself. */
export function CodeRef({ root, value, preview }: { root: string; value: string; preview?: boolean }) {
  const project = useContext(ProjectId);
  const [copied, setCopied] = useState(false);
  const [open, setOpen] = useState(false);
  const ref = parseCodeRef(value);
  const href = editorLink(root, ref);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      // Clipboard can be blocked; the text is still selectable.
    }
  };
  return (
    <li className={`code-ref${open ? " is-open" : ""}`}>
      <code title={value}>{value}</code>
      <span className="code-ref-actions">
        {preview && project ? (
          <button type="button" className="code-show" aria-expanded={open} onClick={() => setOpen((o) => !o)} aria-label={`${open ? "Hide" : "Show"} the code of ${value}`}>
            {open ? "Hide" : "Show"}
          </button>
        ) : null}
        {href ? (
          <a className="icon-btn icon-btn-sm" href={href} title="Open in VS Code" aria-label={`Open ${value} in VS Code`}>
            <ExternalIcon size={14} />
          </a>
        ) : null}
        <button type="button" className="icon-btn icon-btn-sm" onClick={copy} aria-label={`Copy ${value}`} title="Copy">
          {copied ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
        </button>
      </span>
      {open && project ? <Lines project={project} value={value} /> : null}
    </li>
  );
}

function Lines({ project, value }: { project: string; value: string }) {
  const [got, setGot] = useState<CodePreview | string | null>(null);
  useEffect(() => {
    let live = true;
    setGot(null);
    api.code(project, value).then(
      (p) => live && setGot(p),
      (e: Error) => live && setGot(e.message),
    );
    return () => {
      live = false;
    };
  }, [project, value]);
  if (got === null) return <p className="code-note muted small">Reading the file…</p>;
  if (typeof got === "string") return <p className="code-note muted small">{got}</p>;
  return (
    <pre className="code-lines" tabIndex={0} aria-label={`Code of ${value}`}>
      {got.lines.map((l, i) => {
        const n = got.start + i;
        return (
          <span key={n} className={n >= got.from && n <= got.to ? "is-cited" : undefined}>
            <i aria-hidden="true">{n}</i>
            {l || " "}
            {"\n"}
          </span>
        );
      })}
    </pre>
  );
}

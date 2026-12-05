import { useState } from "react";
import { editorLink, parseCodeRef } from "../util";
import { CheckIcon, CopyIcon, ExternalIcon } from "./Icons";

/** A code reference with an "open in editor" link and a copy button. */
export function CodeRef({ root, value }: { root: string; value: string }) {
  const [copied, setCopied] = useState(false);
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
    <li className="code-ref">
      <code title={value}>{value}</code>
      <span className="code-ref-actions">
        {href ? (
          <a className="icon-btn icon-btn-sm" href={href} title="Open in VS Code" aria-label={`Open ${value} in VS Code`}>
            <ExternalIcon size={14} />
          </a>
        ) : null}
        <button type="button" className="icon-btn icon-btn-sm" onClick={copy} aria-label={`Copy ${value}`} title="Copy">
          {copied ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
        </button>
      </span>
    </li>
  );
}

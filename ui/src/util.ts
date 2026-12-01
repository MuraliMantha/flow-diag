export interface ParsedRef {
  file: string;
  line?: number;
  label: string;
}

/** "apps/billing/views.py:88" or "apps/billing/views.py:88-120" or a plain path. */
export function parseCodeRef(ref: string): ParsedRef {
  const match = /^(.*?)(?::(\d+)(?:-\d+)?)?$/.exec(ref.trim());
  const file = match?.[1] || ref.trim();
  const line = match?.[2] ? Number(match[2]) : undefined;
  return { file, line, label: ref.trim() };
}

/** A vscode:// link that opens the file at the line, or null for non-file refs. */
export function editorLink(root: string, ref: ParsedRef): string | null {
  // Only things that look like paths: no spaces-only words, no URLs.
  if (!/[\\/.]/.test(ref.file) || /^[a-z]+:\/\//i.test(ref.file)) return null;
  const rootPosix = root.replace(/\\/g, "/").replace(/\/+$/, "");
  const rel = ref.file.replace(/\\/g, "/").replace(/^\.?\//, "");
  const abs = /^([a-z]:)?\//i.test(rel) ? rel : `${rootPosix}/${rel}`;
  const withLeadingSlash = abs.startsWith("/") ? abs : `/${abs}`;
  return `vscode://file${encodeURI(withLeadingSlash)}${ref.line ? `:${ref.line}` : ""}`;
}

export function timeAgo(iso: string | undefined, now = Date.now()): string {
  if (!iso) return "";
  const seconds = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
}

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

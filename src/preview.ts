import { promises as fs } from "node:fs";
import path from "node:path";
import { parseRef } from "./refs.js";
import type { FlowMap } from "./shared/schema.js";

/** Files that hold secrets are never shown, whatever the map says. */
const SECRET = [
  /^\.env/i, /\.env$/i, /^\.(npmrc|pypirc|netrc|pgpass|htpasswd|git-credentials|dockercfg)$/i, /\.(pem|key|p12|pfx|jks|keystore|kdbx|ppk|asc|gpg|tfvars|tfstate|ovpn)$/i,
  /^id_(rsa|dsa|ecdsa|ed25519)/i, /(^|[._-])(secrets?|credentials?|passwords?)\.(json|ya?ml|toml|ini|txt|properties|xml|conf|cfg)$/i, /^(service[-_]?account).*\.json$/i, /\.tfstate\./i,
];
const SECRET_DIR = /^\.(git|ssh|aws|gnupg|azure|kube|docker)$/i;
const MAX_SIZE = 2_000_000;
const BEFORE = 4;
const AFTER = 30;
const MAX_LINES = 80;

export class PreviewError extends Error {}

export const isSecretPath = (rel: string) => {
  const parts = rel.split(/[\\/]/);
  return parts.some((p) => SECRET_DIR.test(p) || SECRET.some((re) => re.test(p.replace(/[ .]+$/, "").replace(/:.*$/, ""))));
};

export interface Preview {
  file: string;
  /** First line shown (1-based). */
  start: number;
  /** The cited lines. */
  from: number;
  to: number;
  lines: string[];
  total: number;
}

function cited(map: FlowMap, ref: string): boolean {
  return (
    map.traces.some((t) => t.steps.some((s) => s.code?.includes(ref))) ||
    map.inventory.some((e) => e.code === ref) ||
    map.modules.some((m) => m.components?.some((c) => c.code === ref))
  );
}

/**
 * A few lines of a file the map cites. Refuses anything not cited word for
 * word, outside the project once links are resolved, or that may hold secrets.
 */
export async function previewCode(root: string, map: FlowMap, ref: string): Promise<Preview> {
  if (!cited(map, ref)) throw new PreviewError("The map does not point at this code.");
  const { file, line, end } = parseRef(ref);
  if (path.isAbsolute(file) || /[\0:]/.test(file) || file.split(/[\\/]/).includes("..")) throw new PreviewError("Only files inside the project can be shown.");
  if (isSecretPath(file)) throw new PreviewError("This file may hold secrets, so it is not shown.");
  let real: string;
  let base: string;
  try {
    [real, base] = await Promise.all([fs.realpath(path.join(root, file)), fs.realpath(root)]);
  } catch {
    throw new PreviewError("The file is not there any more.");
  }
  const rel = path.relative(base, real);
  if (!rel || rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) throw new PreviewError("Only files inside the project can be shown.");
  if (isSecretPath(rel)) throw new PreviewError("This file may hold secrets, so it is not shown.");
  const handle = await fs.open(real, "r");
  let content: Buffer;
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new PreviewError("This is a folder.");
    if (stat.size > MAX_SIZE) throw new PreviewError("The file is too large to show.");
    content = await handle.readFile();
  } finally {
    await handle.close();
  }
  if (content.includes(0)) throw new PreviewError("This is not a text file.");
  const lines = content.toString("utf8").split(/\r?\n/);
  const from = line ?? 1;
  if (from > lines.length) throw new PreviewError("That line is past the end of the file.");
  const to = Math.min(Math.max(end ?? from, from), lines.length);
  const start = Math.max(1, from - BEFORE);
  const stop = Math.min(lines.length, start + MAX_LINES - 1, Math.max(to + BEFORE, from + AFTER));
  return { file, start, from, to, lines: lines.slice(start - 1, stop).map((l) => (l.length > 400 ? `${l.slice(0, 400)}…` : l)), total: lines.length };
}

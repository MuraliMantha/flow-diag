import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { defaultUiDir } from "./server.js";
import { plainCoverage } from "./shared/plain.js";
import { publicMap, shareFindings, type Finding } from "./shared/public.js";
import type { FlowMap } from "./shared/schema.js";
import { MAP_DIR } from "./store.js";

export interface Published {
  findings: Finding[];
  /** Missing when nothing was written. */
  file?: string;
  bytes?: number;
  plain: number;
}

const html = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** One page that needs nothing else. It may not load or send anything, and runs only its own script. */
export function pageFor(map: FlowMap, js: string, css: string): string {
  const script = js.replace(/\r\n?/g, "\n").replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
  const hash = createHash("sha256").update(script, "utf8").digest("base64");
  const data = JSON.stringify(map).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark light">
<meta name="robots" content="noindex">
<meta name="referrer" content="no-referrer">
<title>${html(map.project.name)}</title>
<style>${css.replace(/<\/(style)/gi, "<\\/$1")}</style>
</head>
<body>
<div id="root"></div>
<script type="application/json" id="map">${data}</script>
<script>${script}</script>
</body>
</html>
`;
}

export async function publish(root: string, full: FlowMap, opts: { out?: string; anyway?: boolean; uiDir?: string } = {}): Promise<Published> {
  const map = publicMap(full);
  const findings = shareFindings(map);
  const plain = plainCoverage(full).percent;
  if (findings.some((f) => f.secret) || (findings.length && !opts.anyway)) return { findings, plain };
  const ui = opts.uiDir ?? defaultUiDir();
  if (!ui) throw new Error("The page's files are missing. Run 'npm run build' first.");
  const [js, css] = await Promise.all([fs.readFile(path.join(ui, "share.js"), "utf8"), fs.readFile(path.join(ui, "share.css"), "utf8")]);
  const page = pageFor(map, js, css);
  const file = opts.out ?? path.join(root, MAP_DIR, "export", "share.html");
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, page, "utf8");
  return { findings, file, bytes: Buffer.byteLength(page), plain };
}

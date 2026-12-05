/**
 * Export the current view as SVG, PNG, Mermaid or a Markdown document. The SVG
 * is drawn from the same layout data as the screen, as a standalone file with
 * the current theme's colours inlined (no CSS, no fonts to fetch).
 */
import type { ArchGraph, ArchLevel } from "../../src/shared/arch";
import type { ArchLayout } from "../../src/shared/arch-layout";
import { architectureMarkdown, architectureMermaid, processMermaid, traceMermaid } from "../../src/shared/mermaid";
import type { FlowMap, Process, Trace } from "../../src/shared/schema";
import { sequenceLayout } from "../../src/shared/sequence";
import { swimlaneLayout } from "../../src/shared/swimlane";
import { edgeFamily, tone } from "./arch/ArchitectureView";
import { layout as runLayout } from "./arch/elk";

export type ExportTarget =
  | { view: "architecture"; graph: ArchGraph; title: string }
  | { view: "trace"; trace: Trace }
  | { view: "process"; process: Process };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function palette() {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  return {
    bg: v("--canvas", "#fbfcfd"),
    surface: v("--surface-1", "#ffffff"),
    surface2: v("--surface-2", "#f2f4f7"),
    border: v("--border-strong", "#c3cbd5"),
    text: v("--text-1", "#121820"),
    text2: v("--text-2", "#3c4856"),
    text3: v("--text-3", "#5d6a79"),
    edge: v("--edge-flow", "#a8b2bd"),
    accent: v("--accent", "#8a5200"),
    ok: v("--ok", "#0f6c64"),
    danger: v("--danger", "#b3261e"),
    tone: (t: string) => v(`--tone-${t}`, "#5d6a79"),
    fam: (f: string) => v(`--fam-${f}`, "#8794a3"),
  };
}

const FONT = 'font-family="ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif"';
const MONO = 'font-family="ui-monospace, SF Mono, Cascadia Code, Menlo, Consolas, monospace"';

function frame(width: number, height: number, bg: string, body: string, defs = ""): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(width)}" height="${Math.ceil(height)}" viewBox="0 0 ${Math.ceil(width)} ${Math.ceil(height)}" ${FONT}>
<defs>${defs}</defs>
<rect width="100%" height="100%" fill="${bg}"/>
${body}
</svg>
`;
}

const marker = (id: string, color: string) =>
  `<marker id="${id}" viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="9" markerHeight="9" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="${color}"/></marker>`;

/** Cut a label to fit `px` at about 6.8px per character. */
const fit = (s: string, px: number, per = 6.8) => {
  const max = Math.max(4, Math.floor(px / per));
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

/** Word-wrap into at most `lines` lines of `chars` characters. */
function wrap(s: string, chars: number, lines: number): string[] {
  const out: string[] = [];
  let cur = "";
  for (const w of s.split(/\s+/)) {
    if ((cur ? `${cur} ${w}` : w).length > chars && cur) {
      out.push(cur);
      cur = w;
    } else cur = cur ? `${cur} ${w}` : w;
  }
  if (cur) out.push(cur);
  if (out.length > lines) {
    out.length = lines;
    out[lines - 1] = `${out[lines - 1]!.slice(0, chars - 1)}…`;
  }
  return out;
}

function archSvg(lay: ArchLayout, title: string): string {
  const c = palette();
  const pad = 24;
  const top = 40;
  const fams = ["sync", "async", "data", "call", "notify"];
  const defs = fams.map((f) => marker(`a-${f}`, c.fam(f))).join("");
  const parts: string[] = [`<text x="${pad}" y="26" font-size="15" font-weight="700" fill="${c.text}">${esc(title)}</text>`];
  parts.push(`<g transform="translate(${pad}, ${top})">`);
  for (const b of lay.boxes.filter((x) => x.node.group)) {
    const t = c.tone(tone(b.node));
    parts.push(`<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="12" fill="${t}" fill-opacity="0.05" stroke="${t}" stroke-opacity="0.6" stroke-dasharray="6 5"/>`);
    parts.push(`<text x="${b.x + 12}" y="${b.y + 20}" font-size="11" font-weight="700" letter-spacing="0.06em" fill="${c.text3}">${esc(b.node.name.toUpperCase())}</text>`);
  }
  for (const r of lay.routes) {
    const f = edgeFamily(r.edge.kind);
    const dash = f === "async" ? ' stroke-dasharray="7 5"' : f === "notify" ? ' stroke-dasharray="2 4" stroke-linecap="round"' : "";
    const w = Math.min(5, 1.25 + Math.log2(1 + r.edge.traces.length) * 0.6);
    parts.push(`<polyline points="${r.points.map((p) => `${p.x},${p.y}`).join(" ")}" fill="none" stroke="${c.fam(f)}" stroke-width="${w.toFixed(2)}"${dash} marker-end="url(#a-${f})"/>`);
  }
  for (const b of lay.boxes.filter((x) => !x.node.group)) {
    const n = b.node;
    const t = c.tone(tone(n));
    const actor = n.type === "actor";
    parts.push(
      `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="${actor ? b.h / 2 : 8}" fill="${c.surface}" stroke="${actor ? t : c.border}"${n.external ? ' stroke-dasharray="5 3"' : ""}/>`,
    );
    if (!actor) parts.push(`<rect x="${b.x}" y="${b.y}" width="4" height="${b.h}" rx="2" fill="${t}"/>`);
    parts.push(`<text x="${b.x + 16}" y="${b.y + (n.sub ? 25 : 34)}" font-size="13" font-weight="650" fill="${c.text}">${esc(fit(n.name, b.w - 28, 7.4))}</text>`);
    if (n.sub) parts.push(`<text x="${b.x + 16}" y="${b.y + 42}" font-size="11" ${MONO} fill="${c.text3}">${esc(fit(n.sub, b.w - 28, 6.6))}</text>`);
  }
  parts.push("</g>");
  return frame(lay.width + pad * 2, lay.height + top + pad, c.bg, parts.join("\n"), defs);
}

function traceSvg(map: FlowMap, trace: Trace): string {
  const c = palette();
  const lay = sequenceLayout(map, trace);
  const top = 40;
  const defs = ["sync", "async", "data", "call", "notify"].map((f) => marker(`s-${f}`, c.fam(f))).join("") + marker("s-ret", c.text3);
  const p: string[] = [`<text x="24" y="26" font-size="15" font-weight="700" fill="${c.text}">${esc(trace.name)}</text>`, `<g transform="translate(0, ${top})">`];
  if (lay.boundary) {
    p.push(`<rect x="${lay.boundary.x0}" y="4" width="${lay.boundary.x1 - lay.boundary.x0}" height="${lay.height - 10}" rx="12" fill="${c.tone("system")}" fill-opacity="0.05" stroke="${c.tone("system")}" stroke-opacity="0.5" stroke-dasharray="6 5"/>`);
    p.push(`<text x="${lay.boundary.x0 + 12}" y="${lay.height - 14}" font-size="11" font-weight="700" fill="${c.text3}">${esc(map.project.name.toUpperCase())}</text>`);
  }
  for (const pt of lay.participants) p.push(`<line x1="${pt.x}" y1="58" x2="${pt.x}" y2="${lay.height - 30}" stroke="${c.border}" stroke-dasharray="4 5"/>`);
  for (const f of lay.frames) {
    p.push(`<rect x="${f.x0}" y="${f.y0}" width="${f.x1 - f.x0}" height="${f.y1 - f.y0}" rx="6" fill="none" stroke="${c.fam("async")}" stroke-opacity="0.7"/>`);
    p.push(`<text x="${f.x0 + 8}" y="${f.y0 + 14}" font-size="11" font-weight="650" fill="${c.fam("async")}">${esc(fit(`only when ${f.label}`, f.x1 - f.x0 - 16))}</text>`);
  }
  for (const r of lay.rows) {
    if (r.type === "break") {
      p.push(`<line x1="16" y1="${r.y}" x2="${lay.width - 16}" y2="${r.y}" stroke="${c.border}" stroke-dasharray="2 6"/>`);
      p.push(`<rect x="${lay.width / 2 - 52}" y="${r.y - 10}" width="104" height="20" rx="10" fill="${c.bg}" stroke="${c.border}"/>`);
      p.push(`<text x="${lay.width / 2}" y="${r.y + 4}" font-size="11" font-weight="650" text-anchor="middle" fill="${c.text3}">⋯ later ⋯</text>`);
      continue;
    }
    if (r.type === "return") {
      const left = Math.min(r.x1, r.x2);
      p.push(`<line x1="${r.x1}" y1="${r.y}" x2="${r.x2}" y2="${r.y}" stroke="${c.text3}" stroke-dasharray="4 4" marker-end="url(#s-ret)"/>`);
      p.push(`<text x="${left + Math.abs(r.x2 - r.x1) / 2}" y="${r.y - 6}" font-size="11" font-style="italic" text-anchor="middle" fill="${c.text3}">${esc(fit(r.label, Math.abs(r.x2 - r.x1) - 16))}</text>`);
      continue;
    }
    const f = edgeFamily(r.kind);
    const dash = r.likely ? ' stroke-dasharray="2 4" stroke-linecap="round"' : r.async ? ' stroke-dasharray="7 5"' : "";
    const col = f === "call" ? c.text2 : c.fam(f);
    const label = `${r.n}. ${trace.steps[r.n - 1]!.label}${r.likely ? " (likely)" : ""}`;
    if (r.self) {
      const y0 = r.y - 30;
      p.push(`<path d="M ${r.x1} ${y0} H ${r.x1 + 40} V ${r.y} H ${r.x1 + 3}" fill="none" stroke="${col}" stroke-width="1.75"${dash} marker-end="url(#s-${f})"/>`);
      p.push(`<text x="${r.x1 + 48}" y="${y0 + 18}" font-size="12" ${MONO} fill="${c.text}">${esc(fit(label, lay.colWidth / 2))}</text>`);
    } else {
      const left = Math.min(r.x1, r.x2);
      const span = Math.abs(r.x2 - r.x1);
      p.push(`<line x1="${r.x1}" y1="${r.y}" x2="${r.x2}" y2="${r.y}" stroke="${col}" stroke-width="1.75"${dash} marker-end="url(#s-${f})"/>`);
      p.push(`<text x="${left + span / 2}" y="${r.y - 8}" font-size="12" ${MONO} text-anchor="middle" fill="${c.text}">${esc(fit(label, span - 12, 7.2))}</text>`);
    }
  }
  const w = lay.colWidth - 24;
  for (const pt of lay.participants) {
    const t = c.tone(tone({ type: pt.type === "unknown" ? "module" : pt.type, kind: pt.kind, external: pt.external }));
    const actor = pt.type === "actor";
    p.push(`<rect x="${pt.x - w / 2}" y="6" width="${w}" height="48" rx="${actor ? 24 : 8}" fill="${c.surface}" stroke="${actor ? t : c.border}"${pt.external ? ' stroke-dasharray="5 3"' : ""}/>`);
    if (!actor) p.push(`<rect x="${pt.x - w / 2}" y="6" width="4" height="48" rx="2" fill="${t}"/>`);
    p.push(`<text x="${pt.x}" y="${pt.sub ? 26 : 35}" font-size="13" font-weight="650" text-anchor="middle" fill="${c.text}">${esc(fit(pt.name, w - 16, 7.4))}</text>`);
    if (pt.sub) p.push(`<text x="${pt.x}" y="43" font-size="11" ${MONO} text-anchor="middle" fill="${c.text3}">${esc(fit(pt.sub, w - 16, 6.6))}</text>`);
  }
  p.push("</g>");
  return frame(lay.width, lay.height + top, c.bg, p.join("\n"), defs);
}

function processSvg(map: FlowMap, process: Process): string {
  const c = palette();
  const lay = swimlaneLayout(map, process);
  const top = 64;
  const p: string[] = [
    `<text x="24" y="26" font-size="15" font-weight="700" fill="${c.text}">${esc(process.name)}</text>`,
    `<text x="24" y="48" font-size="12" fill="${c.text2}">${esc(fit(`${process.trigger.description} → ${process.outcome}`, lay.width - 48, 6.4))}</text>`,
    `<g transform="translate(0, ${top})">`,
  ];
  lay.lanes.forEach((l, i) => {
    p.push(`<rect x="0" y="${l.y}" width="${lay.width}" height="${l.height}" fill="${i % 2 ? c.surface2 : c.surface}" stroke="${c.border}" stroke-opacity="0.6"/>`);
    p.push(`<line x1="${lay.laneHeader}" y1="${l.y}" x2="${lay.laneHeader}" y2="${l.y + l.height}" stroke="${c.border}" stroke-opacity="0.6"/>`);
    p.push(`<text x="14" y="${l.y + l.height / 2 + 4}" font-size="13" font-weight="650" fill="${c.text2}">${esc(fit(l.name, lay.laneHeader - 20, 7.2))}</text>`);
  });
  for (const e of lay.edges) {
    p.push(`<polyline points="${e.points.map((q) => `${q.x},${q.y}`).join(" ")}" fill="none" stroke="${e.happy ? c.text2 : c.edge}" stroke-width="${e.happy ? 2 : 1.5}"${e.back ? ' stroke-dasharray="5 4"' : ""} marker-end="url(#p-arrow)"/>`);
    if (e.label && e.labelAt) {
      p.push(`<rect x="${e.labelAt.x - 4}" y="${e.labelAt.y - 12}" width="${e.label.length * 6.6 + 12}" height="17" rx="8" fill="${c.surface}" stroke="${c.border}"/>`);
      p.push(`<text x="${e.labelAt.x + 2}" y="${e.labelAt.y + 1}" font-size="11" font-weight="650" fill="${c.text2}">${esc(e.label)}</text>`);
    }
  }
  for (const n of lay.nodes) {
    const { x, y, w, h } = n;
    const stroke = n.type === "start" || n.type === "end" ? c.ok : n.type === "decision" ? c.fam("async") : n.type === "failure" ? c.danger : c.border;
    if (n.type === "start" || n.type === "end") {
      p.push(`<circle cx="${x}" cy="${y}" r="${w / 2}" fill="${c.surface}" stroke="${stroke}" stroke-width="${n.type === "end" ? 4 : 1.5}"/>`);
      if (n.type === "end") p.push(`<circle cx="${x}" cy="${y}" r="${w / 2 - 6}" fill="${c.ok}"/>`);
      wrap(n.label, 24, 2).forEach((line, i) => p.push(`<text x="${x}" y="${y + h / 2 + 16 + i * 15}" font-size="12" text-anchor="middle" fill="${c.text2}">${esc(line)}</text>`));
      continue;
    }
    if (n.type === "decision") p.push(`<polygon points="${x},${y - h / 2} ${x + w / 2},${y} ${x},${y + h / 2} ${x - w / 2},${y}" fill="${c.surface}" stroke="${stroke}" stroke-width="1.5"/>`);
    else p.push(`<rect x="${x - w / 2}" y="${y - h / 2}" width="${w}" height="${h}" rx="${n.type === "wait" ? h / 2 : 10}" fill="${c.surface}" stroke="${stroke}" stroke-width="${n.type === "failure" ? 2 : 1.5}"${n.type === "wait" ? ' stroke-dasharray="5 4"' : ""}/>`);
    const lines = wrap(n.label, n.type === "decision" ? 16 : 22, n.type === "decision" ? 2 : 3);
    lines.forEach((line, i) => p.push(`<text x="${x}" y="${y + 4 + (i - (lines.length - 1) / 2) * 15}" font-size="12" font-weight="550" text-anchor="middle" fill="${c.text}">${esc(line)}</text>`));
  }
  p.push("</g>");
  return frame(lay.width, lay.height + top, c.bg, p.join("\n"), marker("p-arrow", c.text2));
}

export async function exportSvg(map: FlowMap, target: ExportTarget): Promise<{ svg: string; name: string }> {
  if (target.view === "trace") return { svg: traceSvg(map, target.trace), name: `trace-${target.trace.id}` };
  if (target.view === "process") return { svg: processSvg(map, target.process), name: `process-${target.process.id}` };
  const lay = await runLayout(target.graph);
  return { svg: archSvg(lay, target.title), name: `architecture-L${target.graph.level}${target.graph.focus ? `-${target.graph.focus}` : ""}` };
}

export function exportMermaid(map: FlowMap, target: ExportTarget): string {
  if (target.view === "trace") return traceMermaid(map, target.trace);
  if (target.view === "process") return processMermaid(map, target.process);
  // Level 3 has no flowchart of its own; export the domain's containers view instead.
  const lv = (target.graph.level > 2 ? 2 : target.graph.level) as ArchLevel;
  return architectureMermaid(map, lv, lv === 2 && target.graph.level === 2 ? target.graph.focus : undefined);
}

export function exportMarkdown(map: FlowMap): string {
  return architectureMarkdown(map);
}

export function download(name: string, data: Blob): void {
  const url = URL.createObjectURL(data);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Rasterise an SVG at 2x (data: URL, which the viewer's CSP allows for images). */
export function svgToPng(svg: string): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = 2;
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(img.naturalWidth * scale);
      canvas.height = Math.ceil(img.naturalHeight * scale);
      const ctx = canvas.getContext("2d");
      if (!ctx) return reject(new Error("Canvas is not available"));
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0);
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not encode the PNG"))), "image/png");
    };
    img.onerror = () => reject(new Error("Could not draw the SVG"));
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

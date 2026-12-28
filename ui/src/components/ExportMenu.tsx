import { useEffect, useRef, useState } from "react";
import { mapChecklist } from "../../../src/shared/checklist";
import type { FlowMap } from "../../../src/shared/schema";
import { download, exportMarkdown, exportMermaid, exportSvg, svgToPng, type ExportTarget } from "../exporting";

interface Props {
  map: FlowMap;
  target: ExportTarget;
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "map";

/** The ⇩ menu: this view as SVG, PNG or Mermaid, or the whole map as a Markdown document. */
export function ExportMenu({ map, target }: Props) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const flash = (s: string) => {
    setNote(s);
    window.setTimeout(() => setNote(null), 1800);
  };
  const run = (fn: () => Promise<void> | void) => async () => {
    setOpen(false);
    try {
      await fn();
    } catch (err) {
      flash(`Export failed: ${(err as Error).message}`);
    }
  };
  const base = slug(map.project.name);

  const items: Array<[string, string, () => Promise<void> | void]> = [
    [
      "Copy Mermaid",
      "Paste into GitHub Markdown, issues and pull requests",
      async () => {
        await navigator.clipboard.writeText(`\`\`\`mermaid\n${exportMermaid(map, target)}\n\`\`\`\n`);
        flash("Mermaid copied");
      },
    ],
    [
      "SVG",
      "This view, as drawn",
      async () => {
        const { svg, name } = await exportSvg(map, target);
        download(`${base}-${name}.svg`, new Blob([svg], { type: "image/svg+xml" }));
      },
    ],
    [
      "PNG",
      "This view, at 2x",
      async () => {
        const { svg, name } = await exportSvg(map, target);
        download(`${base}-${name}.png`, await svgToPng(svg));
      },
    ],
    [
      "Mermaid file",
      "This view as .mmd",
      () => {
        const name = target.view === "trace" ? `trace-${target.trace.id}` : target.view === "process" ? `process-${target.process.id}` : `architecture-L${target.graph.level}`;
        download(`${base}-${name}.mmd`, new Blob([`${exportMermaid(map, target)}\n`], { type: "text/plain" }));
      },
    ],
    [
      "Test checklist",
      target.view === "process" ? "Every way through this journey, failures included" : "Every way through every journey",
      () => {
        const only = target.view === "process" ? target.process.id : undefined;
        download(`${base}-${only ? `${only}-` : ""}tests.md`, new Blob([mapChecklist(map, only)], { type: "text/markdown" }));
      },
    ],
    [
      "Architecture document",
      "The whole map as ARCHITECTURE.md",
      () => download("ARCHITECTURE.md", new Blob([exportMarkdown(map)], { type: "text/markdown" })),
    ],
  ];

  return (
    <div className="export" ref={box}>
      <button type="button" className="btn export-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} title="Export this view">
        <span aria-hidden="true">⇩</span> Export
      </button>
      {open ? (
        <div className="export-menu" role="menu">
          {items.map(([label, hint, fn]) => (
            <button key={label} type="button" role="menuitem" className="export-item" onClick={run(fn)}>
              <span>{label}</span>
              <span className="muted small">{hint}</span>
            </button>
          ))}
        </div>
      ) : null}
      {note ? (
        <span className="export-note" role="status">
          {note}
        </span>
      ) : null}
    </div>
  );
}

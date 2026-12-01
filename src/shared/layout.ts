import { LAYERS, type Layer } from "./model.js";

/**
 * Deterministic layout: one column band per layer, left to right
 * (frontend, core, feature, external). Feature modules wrap into as many
 * columns as needed so the map stays roughly as tall as it is wide.
 * The agent never supplies coordinates, so maps stay diff-friendly.
 */

export const NODE_W = 176;
export const NODE_H = 68;
const COL_GAP = 64;
const ROW_GAP = 28;
const BAND_GAP = 40;
const PAD_X = 32;
const PAD_TOP = 56;
const PAD_BOTTOM = 32;
const MAX_FEATURE_ROWS = 6;

export interface NodeBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Centre point, handy for drawing connections and moving the marker. */
  cx: number;
  cy: number;
}

export interface Band {
  layer: Layer;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Layout {
  width: number;
  height: number;
  nodes: Record<string, NodeBox>;
  bands: Band[];
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export function layoutModules(modules: ReadonlyArray<{ id: string; layer: Layer }>): Layout {
  const byLayer = new Map<Layer, string[]>(LAYERS.map((l) => [l, []]));
  for (const m of modules) byLayer.get(m.layer)!.push(m.id);

  const features = byLayer.get("feature")!;
  const featureCols = Math.max(1, Math.ceil(features.length / MAX_FEATURE_ROWS));
  const featureRows = Math.ceil(features.length / featureCols);

  const columnsByLayer: Array<{ layer: Layer; columns: string[][] }> = [];
  for (const layer of LAYERS) {
    const ids = byLayer.get(layer)!;
    if (ids.length === 0) continue;
    // Non-feature layers are a single column unless they are very long.
    const rowsPerCol = layer === "feature" ? featureRows : Math.max(MAX_FEATURE_ROWS, featureRows);
    columnsByLayer.push({ layer, columns: chunk(ids, rowsPerCol) });
  }

  const tallest = Math.max(1, ...columnsByLayer.flatMap((b) => b.columns.map((c) => c.length)));
  const contentH = tallest * NODE_H + (tallest - 1) * ROW_GAP;
  const height = PAD_TOP + contentH + PAD_BOTTOM;

  const nodes: Record<string, NodeBox> = {};
  const bands: Band[] = [];
  let x = PAD_X;

  columnsByLayer.forEach((band, bandIndex) => {
    if (bandIndex > 0) x += BAND_GAP;
    const bandX = x;
    band.columns.forEach((col, colIndex) => {
      if (colIndex > 0) x += COL_GAP;
      // Centre shorter columns vertically so connections stay short.
      const colH = col.length * NODE_H + (col.length - 1) * ROW_GAP;
      let y = PAD_TOP + Math.round((contentH - colH) / 2);
      for (const id of col) {
        nodes[id] = { id, x, y, w: NODE_W, h: NODE_H, cx: x + NODE_W / 2, cy: y + NODE_H / 2 };
        y += NODE_H + ROW_GAP;
      }
      x += NODE_W;
    });
    bands.push({ layer: band.layer, x: bandX - 12, y: PAD_TOP - 36, w: x - bandX + 24, h: contentH + 48 });
  });

  return { width: x + PAD_X, height, nodes, bands };
}

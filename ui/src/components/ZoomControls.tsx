import type { PanZoom } from "../arch/usePanZoom";
import { FitIcon, MinusIcon, PlusIcon } from "./Icons";

export function ZoomControls({ pz, width, height }: { pz: PanZoom; width: number; height: number }) {
  return (
    <div className="zoom-controls" role="group" aria-label="Zoom">
      <button type="button" className="icon-btn" onClick={() => pz.zoomAround(pz.zoom / 1.2)} aria-label="Zoom out" title="Zoom out (-)">
        <MinusIcon />
      </button>
      <button type="button" className="zoom-value" onClick={() => pz.open(width, height)} title="Back to a readable size" aria-label={`Zoom ${Math.round(pz.zoom * 100)}%. Back to a readable size`}>
        {Math.round(pz.zoom * 100)}%
      </button>
      <button type="button" className="icon-btn" onClick={() => pz.zoomAround(pz.zoom * 1.2)} aria-label="Zoom in" title="Zoom in (+)">
        <PlusIcon />
      </button>
      <button type="button" className="icon-btn" onClick={() => pz.fitAll(width, height)} aria-label="Show the whole picture" title="Show the whole picture (0)">
        <FitIcon />
      </button>
    </div>
  );
}

import { useCallback, useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";

const MIN_ZOOM = 0.2;
const MAX_ZOOM = 2;
const clamp = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

export interface PanZoom {
  viewportRef: RefObject<HTMLDivElement | null>;
  zoom: number;
  zoomAround: (next: number, clientX?: number, clientY?: number) => void;
  /**
   * Fit the content; with `minZoom`, never below it (big content then opens at its top, centred).
   * With align "start", content that does not fit opens at its top left (sequence and swimlane
   * diagrams read from the left).
   */
  fit: (width: number, height: number, minZoom?: number, align?: "center" | "start") => void;
  handlers: {
    onPointerDown: (e: PointerEvent<HTMLDivElement>) => void;
    onPointerMove: (e: PointerEvent<HTMLDivElement>) => void;
    onPointerUp: (e: PointerEvent<HTMLDivElement>) => void;
    onPointerCancel: (e: PointerEvent<HTMLDivElement>) => void;
  };
}

/** Scroll-based pan and zoom for a canvas: drag to pan, Ctrl + wheel to zoom. */
export function usePanZoom(): PanZoom {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  const zoomAround = useCallback((next: number, clientX?: number, clientY?: number) => {
    const el = viewportRef.current;
    if (!el) return;
    const prev = zoomRef.current;
    const z = clamp(next);
    if (z === prev) return;
    const rect = el.getBoundingClientRect();
    const px = (clientX ?? rect.left + rect.width / 2) - rect.left;
    const py = (clientY ?? rect.top + rect.height / 2) - rect.top;
    const cx = (el.scrollLeft + px) / prev;
    const cy = (el.scrollTop + py) / prev;
    zoomRef.current = z;
    setZoom(z);
    requestAnimationFrame(() => {
      el.scrollLeft = cx * z - px;
      el.scrollTop = cy * z - py;
    });
  }, []);

  const fit = useCallback((width: number, height: number, minZoom?: number, align: "center" | "start" = "center") => {
    const el = viewportRef.current;
    if (!el || width <= 0 || height <= 0) return;
    const fitZoom = Math.min((el.clientWidth - 32) / width, (el.clientHeight - 32) / height, 1.1);
    const z = clamp(minZoom ? Math.max(fitZoom, minZoom) : fitZoom);
    zoomRef.current = z;
    setZoom(z);
    requestAnimationFrame(() => {
      el.scrollLeft = align === "start" ? 0 : Math.max(0, (width * z - el.clientWidth) / 2);
      el.scrollTop = minZoom && fitZoom < minZoom ? 0 : Math.max(0, (height * z - el.clientHeight) / 2);
    });
  }, []);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoomAround(zoomRef.current * Math.exp(-e.deltaY * 0.0025), e.clientX, e.clientY);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomAround]);

  const drag = useRef<{ x: number; y: number; left: number; top: number; id: number; moved: boolean } | null>(null);
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button, a, [data-no-pan]")) return;
    const el = viewportRef.current!;
    drag.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop, id: e.pointerId, moved: false };
    el.setPointerCapture(e.pointerId);
    el.classList.add("is-panning");
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const el = viewportRef.current!;
    d.moved ||= Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > 3;
    el.scrollLeft = d.left - (e.clientX - d.x);
    el.scrollTop = d.top - (e.clientY - d.y);
  };
  const end = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id !== e.pointerId) return;
    drag.current = null;
    viewportRef.current?.classList.remove("is-panning");
  };

  return { viewportRef, zoom, zoomAround, fit, handlers: { onPointerDown, onPointerMove, onPointerUp: end, onPointerCancel: end } };
}

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent, type RefObject } from "react";

const MIN_ZOOM = 0.2;
const MAX_ZOOM = 2;
/** Labels are 13px: below this they are smaller than 11px on screen. A view never opens smaller. */
export const READABLE_ZOOM = 11 / 13;
const clamp = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

export interface PanZoom {
  viewportRef: RefObject<HTMLDivElement | null>;
  zoom: number;
  /** Inside width of the canvas in pixels; 0 until measured. */
  room: number;
  zoomAround: (next: number, clientX?: number, clientY?: number) => void;
  /** Open at the top, as wide as the canvas allows, never below a readable size. */
  open: (width: number, height: number) => void;
  /** The whole picture on one screen, however small. */
  fitAll: (width: number, height: number) => void;
  /** The content or the canvas changed size: fit again, keeping the place, unless the reader chose a zoom. */
  refit: (width: number, height: number) => void;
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
  const [room, setRoom] = useState(0);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  /** The reader picked a zoom: leave it alone until the next picture. */
  const chosen = useRef(false);

  const zoomAround = useCallback((next: number, clientX?: number, clientY?: number) => {
    const el = viewportRef.current;
    if (!el) return;
    const prev = zoomRef.current;
    const z = clamp(next);
    if (z === prev) return;
    chosen.current = true;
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

  const widthZoom = (el: HTMLElement, width: number) => clamp(Math.max(READABLE_ZOOM, Math.min(1, (el.clientWidth - 16) / width)));

  const open = useCallback((width: number, height: number) => {
    const el = viewportRef.current;
    if (!el || width <= 0 || height <= 0) return;
    chosen.current = false;
    const z = widthZoom(el, width);
    zoomRef.current = z;
    setZoom(z);
    requestAnimationFrame(() => {
      el.scrollLeft = 0;
      el.scrollTop = 0;
    });
  }, []);

  const fitAll = useCallback((width: number, height: number) => {
    const el = viewportRef.current;
    if (!el || width <= 0 || height <= 0) return;
    chosen.current = true;
    const z = clamp(Math.min((el.clientWidth - 24) / width, (el.clientHeight - 24) / height, 1.1));
    zoomRef.current = z;
    setZoom(z);
    requestAnimationFrame(() => {
      el.scrollLeft = 0;
      el.scrollTop = 0;
    });
  }, []);

  const refit = useCallback((width: number, _height: number) => {
    const el = viewportRef.current;
    if (!el || chosen.current || width <= 0) return;
    const prev = zoomRef.current;
    const z = widthZoom(el, width);
    if (Math.abs(z - prev) < 0.001) return;
    const top = el.scrollTop / prev;
    zoomRef.current = z;
    setZoom(z);
    requestAnimationFrame(() => {
      el.scrollTop = top * z;
    });
  }, []);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const measure = () => setRoom(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoomAround(zoomRef.current * Math.exp(-e.deltaY * 0.0025), e.clientX, e.clientY);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      ro.disconnect();
      el.removeEventListener("wheel", onWheel);
    };
  }, [zoomAround]);

  const drag = useRef<{ x: number; y: number; left: number; top: number; id: number } | null>(null);
  const handlers = useMemo(() => {
    const end = (e: PointerEvent<HTMLDivElement>) => {
      if (drag.current?.id !== e.pointerId) return;
      drag.current = null;
      viewportRef.current?.classList.remove("is-panning");
    };
    return {
      onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
        if (e.button !== 0 || (e.target as HTMLElement).closest("button, a, [data-no-pan]")) return;
        const el = viewportRef.current!;
        // The scrollbars keep working as scrollbars.
        const r = el.getBoundingClientRect();
        if (e.clientX - r.left > el.clientWidth || e.clientY - r.top > el.clientHeight) return;
        drag.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop, id: e.pointerId };
        el.setPointerCapture(e.pointerId);
        el.classList.add("is-panning");
      },
      onPointerMove: (e: PointerEvent<HTMLDivElement>) => {
        const d = drag.current;
        if (!d || d.id !== e.pointerId) return;
        const el = viewportRef.current!;
        el.scrollLeft = d.left - (e.clientX - d.x);
        el.scrollTop = d.top - (e.clientY - d.y);
      },
      onPointerUp: end,
      onPointerCancel: end,
    };
  }, []);

  return useMemo(() => ({ viewportRef, zoom, room, zoomAround, open, fitAll, refit, handlers }), [zoom, room, zoomAround, open, fitAll, refit, handlers]);
}

/** `+` `-` `0` while the canvas is on screen. */
export function useZoomKeys(pz: PanZoom, width: number, height: number): void {
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "+" || e.key === "=") pz.zoomAround(pz.zoom * 1.2);
      else if (e.key === "-" || e.key === "_") pz.zoomAround(pz.zoom / 1.2);
      else if (e.key === "0") pz.fitAll(width, height);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pz, width, height]);
}

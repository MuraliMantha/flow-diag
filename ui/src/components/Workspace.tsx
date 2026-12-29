import { createContext, useCallback, useContext, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { isTypingTarget } from "../util";
import { PeekCard, type Peek } from "./PeekCard";
import { PanelLeftIcon, PanelRightIcon } from "./Icons";

/** Space on the right of the canvas covered by the details drawer. */
export const DrawerWidth = createContext(0);
export const useDrawerWidth = () => useContext(DrawerWidth);

const MIN = 220;
const MAX = 480;
const KEY = "flow-diag:panels:v1";
/** Below these window widths a panel opens over the diagram instead of beside it. */
const DOCK_RIGHT = 1400;
const DOCK_LEFT = 1100;

interface Side {
  open: boolean;
  width: number;
}
interface Panels {
  left: Side;
  right: Side;
}
const DEFAULTS: Panels = { left: { open: true, width: 256 }, right: { open: true, width: 344 } };

function readPanels(view: string): Panels {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, Partial<Panels>>;
    const side = (s: Partial<Side> | undefined, d: Side): Side => ({
      open: typeof s?.open === "boolean" ? s.open : d.open,
      width: typeof s?.width === "number" ? Math.min(MAX, Math.max(MIN, s.width)) : d.width,
    });
    return { left: side(all[view]?.left, DEFAULTS.left), right: side(all[view]?.right, DEFAULTS.right) };
  } catch {
    return DEFAULTS;
  }
}

function writePanels(view: string, panels: Panels): void {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, Panels>;
    localStorage.setItem(KEY, JSON.stringify({ ...all, [view]: panels }));
  } catch {
    /* storage off: the panels still work for this page */
  }
}

function useWindowWidth(): number {
  const [w, setW] = useState(() => window.innerWidth);
  useEffect(() => {
    const on = () => setW(window.innerWidth);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return w;
}

interface Props {
  /** Widths and open/closed are remembered per view. */
  view: string;
  left: ReactNode;
  leftName: string;
  right?: ReactNode;
  rightName?: string;
  /** What is selected (null = nothing). On a small screen a new selection opens the details over the diagram. */
  selection: string | null;
  /** Opens the details when this number changes (the "Rules" chip). */
  openRight?: number;
  focus: boolean;
  /** Shown beside the clicked box while the details are closed, so a click always shows something. */
  peek?: Peek | null;
  children: ReactNode;
}

/** The three parts of a view: a list, the diagram, the details. Both side panels fold to a thin rail. */
export function Workspace({ view, left, leftName, right, rightName = "Details", selection, openRight = 0, focus, peek, children }: Props) {
  const [panels, setPanels] = useState(() => readPanels(view));
  const width = useWindowWidth();
  const dockLeft = width >= DOCK_LEFT;
  const dockRight = width >= DOCK_RIGHT;
  const [over, setOver] = useState<"left" | "right" | null>(null);

  const update = useCallback(
    (side: "left" | "right", patch: Partial<Side>) =>
      setPanels((p) => {
        const next = { ...p, [side]: { ...p[side], ...patch } };
        writePanels(view, next);
        return next;
      }),
    [view],
  );
  const toggle = useCallback(
    (side: "left" | "right") => {
      const docked = side === "left" ? dockLeft : dockRight;
      if (docked) update(side, { open: !panels[side].open });
      else {
        if (side === "right") dismissed.current = over === "right";
        setOver(over === side ? null : side);
      }
    },
    [dockLeft, dockRight, panels, update, over],
  );

  // A selection opens the drawer, clearing it closes the drawer. Closed by hand, it stays closed until
  // the selection is cleared, so playing through the steps does not keep reopening it.
  const dismissed = useRef(false);
  useEffect(() => {
    if (!selection) dismissed.current = false;
    if (!dockRight && !dismissed.current) setOver(selection ? "right" : null);
  }, [selection, dockRight]);
  const asked = useRef(openRight);
  useEffect(() => {
    if (asked.current === openRight) return;
    asked.current = openRight;
    if (dockRight) update("right", { open: true });
    else setOver("right");
  }, [openRight, dockRight, update]);

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (isTypingTarget(e.target) || e.ctrlKey || e.metaKey) return;
      if (e.key === "[") toggle("left");
      else if (e.key === "]" && right) toggle("right");
      else if (e.key === "Escape" && over) setOver(null);
      else return;
      if (e.key !== "Escape") e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle, over, right]);

  const leftOpen = dockLeft ? panels.left.open : over === "left";
  const rightOpen = !!right && (dockRight ? panels.right.open : over === "right");
  const [shut, setShut] = useState<string | null>(null);
  useEffect(() => {
    if (!selection) setShut(null);
  }, [selection]);
  const style = { "--left-w": `${panels.left.width}px`, "--right-w": `${panels.right.width}px` } as CSSProperties;
  const drawer = rightOpen && !dockRight && !focus ? panels.right.width : 0;

  return (
    <DrawerWidth.Provider value={drawer}>
      <div className={`workspace${focus ? " is-focus" : ""}`} style={style}>
        <Panel side="left" name={leftName} open={leftOpen} over={!dockLeft} width={panels.left.width} onToggle={() => toggle("left")} onResize={(w) => update("left", { width: w })}>
          {left}
        </Panel>
        {children}
        {peek && selection && right && (!rightOpen || focus) && shut !== selection ? (
          <PeekCard peek={peek} selection={selection} onClose={() => setShut(selection)} onMore={focus ? undefined : () => (dockRight ? update("right", { open: true }) : setOver("right"))} />
        ) : null}
        {right ? (
          <Panel side="right" name={rightName} open={rightOpen} over={!dockRight} width={panels.right.width} onToggle={() => toggle("right")} onResize={(w) => update("right", { width: w })}>
            {right}
          </Panel>
        ) : null}
      </div>
    </DrawerWidth.Provider>
  );
}

interface PanelProps {
  side: "left" | "right";
  name: string;
  open: boolean;
  over: boolean;
  width: number;
  onToggle: () => void;
  onResize: (w: number) => void;
  children: ReactNode;
}

function Panel({ side, name, open, over, width, onToggle, onResize, children }: PanelProps) {
  const Icon = side === "left" ? PanelLeftIcon : PanelRightIcon;
  const key = side === "left" ? "[" : "]";
  const drag = useRef<{ x: number; w: number } | null>(null);
  const size = (w: number) => onResize(Math.round(Math.min(MAX, Math.max(MIN, w))));
  const out = side === "left" ? 1 : -1;
  return (
    <div className={`side side-${side}${open ? " is-open" : ""}${over ? " is-over" : ""}`}>
      <div className="side-rail" aria-hidden={open && !over ? "true" : undefined} hidden={open && !over}>
        <button type="button" className="icon-btn" onClick={onToggle} aria-expanded={open} aria-label={`${open ? "Hide" : "Show"} ${name.toLowerCase()}`} title={`${open ? "Hide" : "Show"} ${name.toLowerCase()} (${key})`}>
          <Icon />
        </button>
        <span className="side-rail-name" aria-hidden="true">
          {name}
        </span>
      </div>
      {open ? (
        <div className="side-body">
          <div className="side-head">
            <span className="side-title">{name}</span>
            <button type="button" className="icon-btn icon-btn-sm" onClick={onToggle} aria-label={`Hide ${name.toLowerCase()}`} title={`Hide (${key})`}>
              <Icon />
            </button>
          </div>
          {children}
          <div
            className="side-grip"
            role="separator"
            aria-orientation="vertical"
            aria-label={`Width of ${name.toLowerCase()}`}
            aria-valuenow={width}
            aria-valuemin={MIN}
            aria-valuemax={MAX}
            tabIndex={0}
            onPointerDown={(e: PointerEvent<HTMLDivElement>) => {
              drag.current = { x: e.clientX, w: width };
              e.currentTarget.setPointerCapture(e.pointerId);
              e.preventDefault();
            }}
            onPointerMove={(e) => drag.current && size(drag.current.w + (e.clientX - drag.current.x) * out)}
            onPointerUp={() => (drag.current = null)}
            onPointerCancel={() => (drag.current = null)}
            onDoubleClick={() => size(DEFAULTS[side].width)}
            onKeyDown={(e: KeyboardEvent) => {
              const d = e.key === "ArrowRight" ? 16 : e.key === "ArrowLeft" ? -16 : 0;
              if (!d) return;
              e.preventDefault();
              e.stopPropagation();
              size(width + d * out);
            }}
          />
        </div>
      ) : null}
    </div>
  );
}

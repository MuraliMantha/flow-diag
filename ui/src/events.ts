/**
 * One live connection for all open tabs. A browser allows only six
 * connections to one address, and a live connection keeps one busy for good,
 * so several tabs with their own would leave none to load a map with.
 * The tab that holds the lock listens and tells the others.
 */
export type LinkState = "connecting" | "live" | "offline";
export interface Live {
  onEvent: (type: string, data: string) => void;
  onState: (state: LinkState) => void;
  /** The connection was away for a moment: something may have been missed. */
  onResync: () => void;
}
const NAME = "flow-diag:events";
const EVENTS = ["projects", "map", "focus"];
type Message = { kind: "event"; type: string; data: string } | { kind: "state"; state: LinkState } | { kind: "resync" } | { kind: "ask" };

export function listen(live: Live): () => void {
  let source: EventSource | null = null;
  let state: LinkState = "connecting";
  let stop: (() => void) | null = null;
  const locks = navigator.locks as LockManager | undefined;
  const channel = locks && "BroadcastChannel" in window ? new BroadcastChannel(NAME) : null;
  const tell = (m: Message) => channel?.postMessage(m);

  const connect = (takeover: boolean) => {
    let away = takeover;
    const set = (s: LinkState) => {
      state = s;
      live.onState(s);
      tell({ kind: "state", state: s });
    };
    source = new EventSource("/api/events");
    source.onopen = () => {
      set("live");
      if (away) {
        live.onResync();
        tell({ kind: "resync" });
      }
      away = true;
    };
    source.onerror = () => set(source?.readyState === EventSource.CLOSED ? "offline" : "connecting");
    for (const type of EVENTS)
      source.addEventListener(type, (e) => {
        const data = (e as MessageEvent).data as string;
        live.onEvent(type, data);
        tell({ kind: "event", type, data });
      });
  };
  const start = () => {
    if (!locks || !channel) return connect(false);
    const off = new AbortController();
    let release = () => {};
    const asked = performance.now();
    locks
      .request(NAME, { signal: off.signal }, () => {
        connect(performance.now() - asked > 1000);
        return new Promise<void>((done) => (release = done));
      })
      .catch(() => {});
    stop = () => {
      off.abort();
      release();
    };
    tell({ kind: "ask" });
  };
  const end = () => {
    source?.close();
    source = null;
    stop?.();
    stop = null;
  };
  if (channel)
    channel.onmessage = (e: MessageEvent<Message>) => {
      const m = e.data;
      if (m.kind === "ask") return source ? tell({ kind: "state", state }) : undefined;
      if (source) return;
      if (m.kind === "event") live.onEvent(m.type, m.data);
      else if (m.kind === "resync") live.onResync();
      else live.onState(m.state);
    };
  // A page kept for the Back button must not keep the connection.
  const back = (e: PageTransitionEvent) => {
    if (!e.persisted) return;
    start();
    live.onResync();
  };
  window.addEventListener("pagehide", end);
  window.addEventListener("pageshow", back);
  start();
  return () => {
    window.removeEventListener("pagehide", end);
    window.removeEventListener("pageshow", back);
    end();
    channel?.close();
  };
}

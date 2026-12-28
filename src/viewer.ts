import { spawn } from "node:child_process";
import { DEFAULT_PORT, PRODUCT } from "./version.js";

/** Client helpers used by the CLI and the MCP server to reach the viewer process. */

export type ProbeResult =
  | { state: "running"; version: string; viewers: number }
  | { state: "free" }
  | { state: "taken" };

export function viewerUrl(port: number): string {
  return `http://127.0.0.1:${port}`;
}

export async function probe(port: number, timeoutMs = 1000): Promise<ProbeResult> {
  try {
    const res = await fetch(`${viewerUrl(port)}/api/health`, { signal: AbortSignal.timeout(timeoutMs) });
    const body = (await res.json().catch(() => null)) as { name?: string; version?: string; viewers?: number } | null;
    if (res.ok && body?.name === PRODUCT) {
      return { state: "running", version: body.version ?? "unknown", viewers: body.viewers ?? 0 };
    }
    return { state: "taken" };
  } catch (err) {
    const cause = (err as { cause?: { code?: string } }).cause;
    if (cause?.code === "ECONNREFUSED") return { state: "free" };
    // A timeout means something is listening but not answering like us.
    return (err as Error).name === "TimeoutError" ? { state: "taken" } : { state: "free" };
  }
}

const PORTS_TO_TRY = 10;

/** The running viewer at or just above a port, else the first free one. */
export async function findPort(port: number): Promise<{ port: number; running: Extract<ProbeResult, { state: "running" }> | null }> {
  let free: number | null = null;
  for (let p = port; p < Math.min(port + PORTS_TO_TRY, 65536); p++) {
    const got = await probe(p, 500);
    if (got.state === "running") return { port: p, running: got };
    if (got.state === "free") {
      free ??= p;
      // The usual port is free: nothing pushed the viewer further up, unless it was started while the port was taken.
      if (p > port) break;
    }
  }
  if (free === null) throw new Error(`Ports ${port} to ${port + PORTS_TO_TRY - 1} are all in use. Set FLOW_DIAG_PORT to a free one.`);
  return { port: free, running: null };
}

/**
 * Make sure a viewer is listening on `wanted` (or the next free port), starting a detached one if not.
 * The viewer outlives the agent session that started it, so one browser tab
 * keeps working across sessions and projects.
 */
export async function ensureViewer(wanted: number): Promise<{ url: string; port: number; started: boolean; viewers: number }> {
  const found = await findPort(wanted);
  const port = found.port;
  if (found.running) return { url: viewerUrl(port), port, started: false, viewers: found.running.viewers };

  const entry = process.argv[1];
  if (!entry) throw new Error("Cannot locate the flow-diag CLI to start the viewer.");
  const child = spawn(
    process.execPath,
    [...process.execArgv, entry, "serve", "--port", String(port), "--no-open", "--quiet"],
    { detached: true, stdio: "ignore", windowsHide: true, env: process.env },
  );
  child.unref();

  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 200));
    const next = await probe(port, 500);
    if (next.state === "running") return { url: viewerUrl(port), port, started: true, viewers: next.viewers };
  }
  throw new Error(`The viewer did not start on port ${port} within 10 seconds.`);
}

export interface FocusRequest {
  projectDir?: string;
  projectId?: string;
  flowId?: string;
  moduleId?: string;
  /** Map format v2 views. */
  view?: "architecture" | "process" | "trace";
  id?: string;
  level?: number;
}

export async function sendFocus(
  port: number,
  focus: FocusRequest,
): Promise<{ projectId: string; viewers: number }> {
  const res = await fetch(`${viewerUrl(port)}/api/focus`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(focus),
    signal: AbortSignal.timeout(5000),
  });
  const body = (await res.json().catch(() => ({}))) as { error?: string; projectId?: string; viewers?: number };
  if (!res.ok) throw new Error(body.error ?? `Viewer returned HTTP ${res.status}`);
  return { projectId: body.projectId ?? "", viewers: body.viewers ?? 0 };
}

export function buildViewerLink(
  port: number,
  projectId: string,
  at: { flowId?: string; moduleId?: string; view?: string; id?: string; level?: number } = {},
): string {
  const params = new URLSearchParams({ project: projectId });
  if (at.view) params.set("view", at.view);
  if (at.id) params.set("id", at.id);
  if (at.level !== undefined) params.set("level", String(at.level));
  if (at.flowId) params.set("flow", at.flowId);
  if (at.moduleId) params.set("module", at.moduleId);
  return `${viewerUrl(port)}/?${params.toString()}`;
}

/** Open a URL in the default browser without a shell, so the URL is never interpreted. */
export function openBrowser(url: string): void {
  const [cmd, args] =
    process.platform === "win32"
      ? ["rundll32", ["url.dll,FileProtocolHandler", url]]
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]];
  try {
    const child = spawn(cmd, args, { detached: true, stdio: "ignore", windowsHide: true });
    child.on("error", () => {});
    child.unref();
  } catch {
    // Opening a browser is a convenience; the caller always prints the URL too.
  }
}

export function resolvePort(explicit?: string | number): number {
  const raw = explicit ?? process.env.FLOW_DIAG_PORT;
  if (raw === undefined || raw === "") return DEFAULT_PORT;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`Invalid port '${raw}'.`);
  return port;
}

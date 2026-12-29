import { existsSync, promises as fs } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  forgetProject,
  listProjects,
  mapPath,
  readMap,
  withMap,
  writeMap,
  registerProject,
  resolveProjectRoot,
} from "./store.js";
import { parseMapText, readGitMap } from "./export.js";
import { changesSinceMap, stampSave, type Changes } from "./changes.js";
import { previewCode, PreviewError } from "./preview.js";
import { checkRefs, planRepair, type RefReport } from "./refs.js";
import { PRODUCT, VERSION } from "./version.js";

export interface ServerOptions {
  port: number;
  /** Serve the built UI from this folder. `null` serves the API only (UI dev mode). */
  uiDir?: string | null;
  log?: (message: string) => void;
}

export interface ViewerServer {
  port: number;
  url: string;
  close(): Promise<void>;
}

const MAX_BODY = 16 * 1024;
/** An older map sent for comparison. */
const MAX_COMPARE_BODY = 32 * 1024 * 1024;
/** Re-check code references at most every 30 s while the map is unchanged (the code may change). */
const REFS_TTL_MS = 30_000;
const POLL_MS = 1500;
const HEARTBEAT_MS = 25_000;

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
};

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'none'",
].join("; ");

export function defaultUiDir(): string | null {
  const fromEnv = process.env.FLOW_DIAG_UI_DIR;
  if (fromEnv) return fromEnv;
  // The bundled CLI lives in dist/cli.js next to dist/ui/.
  const bundled = fileURLToPath(new URL("./ui/", import.meta.url));
  return existsSync(path.join(bundled, "index.html")) ? bundled : null;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function send(res: http.ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(text),
    ...headers,
  });
  res.end(text);
}

async function readJson(req: http.IncomingMessage, limit = MAX_BODY): Promise<unknown> {
  const type = req.headers["content-type"] ?? "";
  if (!type.toLowerCase().startsWith("application/json")) {
    throw new HttpError(415, "Content-Type must be application/json");
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new HttpError(413, "Request body too large");
    chunks.push(chunk as Buffer);
  }
  if (size === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "Body is not valid JSON");
  }
}

function optionalString(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string" || value.length > 1000) throw new HttpError(400, `${field} must be a string`);
  return value;
}

function optionalView(value: unknown): "architecture" | "process" | "trace" | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (value === "architecture" || value === "process" || value === "trace") return value;
  throw new HttpError(400, "view must be 'architecture', 'process' or 'trace'");
}

function optionalLevel(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 4) throw new HttpError(400, "level must be an integer from 0 to 4");
  return value;
}

export async function startServer(options: ServerOptions): Promise<ViewerServer> {
  const log = options.log ?? (() => {});
  const uiDir = options.uiDir === undefined ? defaultUiDir() : options.uiDir;
  const clients = new Set<http.ServerResponse>();
  let actualPort = options.port;

  // --- change detection -------------------------------------------------
  // Polling a handful of stat() calls is cheap and behaves the same on every
  // platform and file system, unlike fs.watch. It only runs while a browser
  // tab is connected.
  let lastSignature = "";
  const lastMtimes = new Map<string, number>();
  let pollTimer: NodeJS.Timeout | null = null;

  function broadcast(event: string, data: unknown): void {
    const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of clients) client.write(frame);
  }

  async function poll(): Promise<void> {
    const projects = await listProjects();
    const signature = projects.map((p) => `${p.id}:${p.name}`).join("|");
    if (signature !== lastSignature) {
      if (lastSignature) broadcast("projects", {});
      lastSignature = signature;
    }
    await Promise.all(
      projects.map(async (p) => {
        let mtime = 0;
        try {
          mtime = (await fs.stat(mapPath(p.root))).mtimeMs;
        } catch {
          mtime = 0;
        }
        const previous = lastMtimes.get(p.id);
        if (previous !== undefined && previous !== mtime) broadcast("map", { projectId: p.id });
        lastMtimes.set(p.id, mtime);
      }),
    );
  }

  function ensurePolling(): void {
    if (pollTimer || clients.size === 0) return;
    const tick = () => {
      poll()
        .catch((err) => log(`watch error: ${(err as Error).message}`))
        .finally(() => {
          pollTimer = clients.size > 0 ? setTimeout(tick, POLL_MS) : null;
        });
    };
    pollTimer = setTimeout(tick, 0);
  }

  // --- request guards ---------------------------------------------------
  function allowedHost(req: http.IncomingMessage): boolean {
    // Blocks DNS-rebinding: only answer to loopback names on our own port.
    const host = (req.headers.host ?? "").toLowerCase();
    return [`127.0.0.1:${actualPort}`, `localhost:${actualPort}`, `[::1]:${actualPort}`].includes(host);
  }

  /** For answers that carry source code: only our own page may ask. */
  function assertOwnPage(req: http.IncomingMessage): void {
    const site = req.headers["sec-fetch-site"];
    if (site && site !== "same-origin" && site !== "none") throw new HttpError(403, "Cross-origin requests are not allowed");
  }

  function assertSameOrigin(req: http.IncomingMessage): void {
    const origin = req.headers.origin;
    if (origin && origin !== `http://${req.headers.host}`) {
      throw new HttpError(403, "Cross-origin requests are not allowed");
    }
  }

  // --- API --------------------------------------------------------------
  async function projectSummaries() {
    const projects = await listProjects();
    return Promise.all(
      projects.map(async (p) => {
        const result = await readMap(p.root).catch((err: Error) => ({
          status: "invalid" as const,
          file: mapPath(p.root),
          errors: [err.message],
        }));
        return {
          id: p.id,
          name: result.status === "ok" ? result.map.project.name : p.name,
          root: p.root,
          status: result.status,
          modifiedAt: result.status === "ok" ? result.modifiedAt : undefined,
          modules: result.status === "ok" ? result.map.containers.length + result.map.modules.length : 0,
          flows: result.status === "ok" ? result.map.traces.length : 0,
        };
      }),
    );
  }

  const refsCache = new Map<string, { key: string; at: number; report: Promise<RefReport> }>();

  const changesCache = new Map<string, { key: string; at: number; report: Promise<Changes> }>();

  async function findProject(id: string) {
    const project = (await listProjects()).find((p) => p.id === id);
    if (!project) throw new HttpError(404, "Unknown project");
    return project;
  }

  async function handleApi(req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<void> {
    const method = req.method ?? "GET";
    const parts = url.pathname.split("/").filter(Boolean); // ["api", ...]

    if (method === "GET" && parts[1] === "health") {
      send(res, 200, { ok: true, name: PRODUCT, version: VERSION, viewers: clients.size });
      return;
    }

    if (method === "GET" && parts[1] === "events") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });
      res.write(`retry: 2000\nevent: hello\ndata: ${JSON.stringify({ version: VERSION })}\n\n`);
      clients.add(res);
      const heartbeat = setInterval(() => res.write(": ping\n\n"), HEARTBEAT_MS);
      req.on("close", () => {
        clearInterval(heartbeat);
        clients.delete(res);
      });
      ensurePolling();
      return;
    }

    if (method === "GET" && parts[1] === "projects" && parts.length === 2) {
      send(res, 200, { projects: await projectSummaries() });
      return;
    }

    if (method === "DELETE" && parts[1] === "projects" && parts.length === 3) {
      assertSameOrigin(req);
      const removed = await forgetProject(parts[2]!);
      if (!removed) throw new HttpError(404, "Unknown project");
      broadcast("projects", {});
      send(res, 200, { ok: true });
      return;
    }

    if (method === "GET" && parts[1] === "map" && parts.length === 3) {
      const project = await findProject(parts[2]!);
      const result = await readMap(project.root);
      send(res, 200, { project: { id: project.id, root: project.root, name: project.name }, ...result });
      return;
    }

    if (method === "GET" && parts[1] === "refs" && parts.length === 3) {
      const project = await findProject(parts[2]!);
      const result = await readMap(project.root);
      if (result.status !== "ok") throw new HttpError(409, "The map is missing or invalid");
      const hit = refsCache.get(project.id);
      const fresh = hit && hit.key === result.modifiedAt && Date.now() - hit.at < REFS_TTL_MS;
      const entry = fresh ? hit : { key: result.modifiedAt, at: Date.now(), report: checkRefs(project.root, result.map) };
      if (!fresh) {
        refsCache.set(project.id, entry);
        entry.report.catch(() => refsCache.delete(project.id));
      }
      send(res, 200, await entry.report);
      return;
    }

    // What changed in the code since the map was checked against it.
    if (method === "GET" && parts[1] === "changes" && parts.length === 3) {
      const project = await findProject(parts[2]!);
      const result = await readMap(project.root);
      if (result.status !== "ok") throw new HttpError(409, "The map is missing or invalid");
      const hit = changesCache.get(project.id);
      const fresh = hit && hit.key === result.modifiedAt && Date.now() - hit.at < REFS_TTL_MS;
      const entry = fresh ? hit : { key: result.modifiedAt, at: Date.now(), report: changesSinceMap(project.root, result.map) };
      if (!fresh) {
        changesCache.set(project.id, entry);
        entry.report.catch(() => changesCache.delete(project.id));
      }
      const c = await entry.report;
      send(res, 200, { tracked: c.tracked, why: c.why, since: c.since, impact: c.impact });
      return;
    }

    // Outdated links that can be moved with certainty: look first (GET), then save (POST).
    if ((method === "GET" || method === "POST") && parts[1] === "refresh" && parts.length === 3) {
      if (method === "POST") {
        assertSameOrigin(req);
        assertOwnPage(req);
      }
      const project = await findProject(parts[2]!);
      const body = method === "POST" ? ((await readJson(req)) as Record<string, unknown>) : {};
      const answer = async () => {
      const result = await readMap(project.root);
      if (result.status !== "ok") throw new HttpError(409, "The map is missing or invalid");
      const plan = await planRepair(project.root, result.map);
      if (method === "POST") {
        // Save only what the reader was shown.
        if (body.modifiedAt !== result.modifiedAt || body.count !== plan.moves.length) throw new HttpError(409, "The map or the code changed in the meantime. Look at the list again.");
        const saved = await writeMap(project.root, await stampSave(project.root, result.map, plan.map), `${PRODUCT} ${VERSION} refresh`, result);
        if (!saved.ok) throw new HttpError(422, saved.errors.slice(0, 5).join("; "));
        refsCache.delete(project.id);
        changesCache.delete(project.id);
        broadcast("map", { projectId: project.id });
      }
      send(res, 200, { modifiedAt: result.modifiedAt, moves: plan.moves, review: plan.review.length });
      };
      await (method === "POST" ? withMap(project.root, answer) : answer());
      return;
    }

    if (method === "GET" && parts[1] === "code" && parts.length === 3) {
      assertOwnPage(req);
      const project = await findProject(parts[2]!);
      const ref = url.searchParams.get("ref") ?? "";
      if (!ref || ref.length > 300) throw new HttpError(400, "ref is required");
      const result = await readMap(project.root);
      if (result.status !== "ok") throw new HttpError(409, "The map is missing or invalid");
      try {
        send(res, 200, await previewCode(project.root, result.map, ref));
      } catch (err) {
        if (err instanceof PreviewError) throw new HttpError(404, err.message);
        throw err;
      }
      return;
    }

    if (method === "POST" && parts[1] === "compare" && parts.length === 3) {
      assertSameOrigin(req);
      const project = await findProject(parts[2]!);
      const body = (await readJson(req, MAX_COMPARE_BODY)) as Record<string, unknown>;
      try {
        if (body.source === "git") {
          const ref = optionalString(body.ref, "ref") ?? "HEAD";
          // `optional`: "is there a committed map?" is a question, not an error.
          const before = body.optional === true ? await readGitMap(project.root, ref).catch(() => null) : await readGitMap(project.root, ref);
          send(res, 200, { label: `git ${ref}`, before });
        } else if (body.source === "file" && typeof body.content === "string") {
          const name = optionalString(body.name, "name") ?? "file";
          send(res, 200, { label: name, before: parseMapText(body.content, name) });
        } else throw new HttpError(400, "source must be 'git' or 'file' (with content)");
      } catch (err) {
        if (err instanceof HttpError) throw err;
        throw new HttpError(422, (err as Error).message);
      }
      return;
    }

    if (method === "POST" && parts[1] === "focus" && parts.length === 2) {
      assertSameOrigin(req);
      const body = (await readJson(req)) as Record<string, unknown>;
      const projectDir = optionalString(body.projectDir, "projectDir");
      let projectId = optionalString(body.projectId, "projectId");
      if (projectDir) {
        let root: string;
        try {
          root = await resolveProjectRoot(projectDir);
        } catch (err) {
          throw new HttpError(400, (err as Error).message);
        }
        const map = await readMap(root);
        const entry = await registerProject(root, map.status === "ok" ? map.map.project.name : undefined);
        projectId = entry.id;
      }
      if (!projectId) throw new HttpError(400, "projectDir or projectId is required");
      await findProject(projectId);
      const focus = {
        projectId,
        flowId: optionalString(body.flowId, "flowId"),
        moduleId: optionalString(body.moduleId, "moduleId"),
        view: optionalView(body.view),
        id: optionalString(body.id, "id"),
        level: optionalLevel(body.level),
      };
      broadcast("projects", {});
      broadcast("focus", focus);
      send(res, 200, { ok: true, ...focus, viewers: clients.size });
      return;
    }

    throw new HttpError(404, "Not found");
  }

  // --- static UI --------------------------------------------------------
  async function handleStatic(res: http.ServerResponse, url: URL): Promise<void> {
    if (!uiDir) {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(`${PRODUCT} API is running. The UI is served by the Vite dev server (npm run dev:ui).\n`);
      return;
    }
    let rel: string;
    try {
      rel = decodeURIComponent(url.pathname);
    } catch {
      throw new HttpError(400, "Bad path");
    }
    const root = path.resolve(uiDir);
    let file = path.resolve(root, `.${rel}`);
    if (file !== root && !file.startsWith(root + path.sep)) throw new HttpError(403, "Forbidden");
    let stat = await fs.stat(file).catch(() => null);
    if (!stat || stat.isDirectory()) {
      // Single-page app: unknown routes get the shell.
      file = path.join(root, "index.html");
      stat = await fs.stat(file).catch(() => null);
      if (!stat) throw new HttpError(404, "UI not found. Run `npm run build:ui`.");
    }
    const ext = path.extname(file).toLowerCase();
    const isAsset = rel.startsWith("/assets/");
    res.writeHead(200, {
      "Content-Type": MIME[ext] ?? "application/octet-stream",
      "Content-Length": stat.size,
      "Cache-Control": isAsset ? "public, max-age=31536000, immutable" : "no-cache",
      ...(ext === ".html" ? { "Content-Security-Policy": CSP } : {}),
    });
    res.end(await fs.readFile(file));
  }

  const server = http.createServer((req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Frame-Options", "DENY");

    const respondError = (err: unknown) => {
      const status = err instanceof HttpError ? err.status : 500;
      if (status === 500) log(`error: ${(err as Error)?.stack ?? String(err)}`);
      if (res.headersSent) {
        res.end();
        return;
      }
      send(res, status, { ok: false, error: err instanceof HttpError ? err.message : "Internal error" });
    };

    try {
      if (!allowedHost(req)) throw new HttpError(421, "Unrecognised Host header");
      const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
      const work = url.pathname.startsWith("/api/") ? handleApi(req, res, url) : handleStatic(res, url);
      work.catch(respondError);
    } catch (err) {
      respondError(err);
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = server.address();
  actualPort = typeof address === "object" && address ? address.port : options.port;
  const url = `http://127.0.0.1:${actualPort}`;
  log(`${PRODUCT} ${VERSION} viewer on ${url}`);

  return {
    port: actualPort,
    url,
    close: () =>
      new Promise<void>((resolve) => {
        if (pollTimer) clearTimeout(pollTimer);
        for (const client of clients) client.end();
        clients.clear();
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  };
}

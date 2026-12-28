import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { startServer, type ViewerServer } from "../src/server.js";
import { projectId, registerProject, writeMap } from "../src/store.js";
import { sampleMap, sampleMapV1 } from "./fixtures.js";

let tmp: string;
let project: string;
let server: ViewerServer;

function raw(
  method: string,
  pathname: string,
  headers: Record<string, string> = {},
  body?: string,
): Promise<{ status: number; body: string; headers: http.IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port: server.port, method, path: pathname, headers },
      (res) => {
        let data = "";
        res.on("data", (c) => (data += c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body: data, headers: res.headers }));
      },
    );
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

before(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "flow-diag-server-"));
  process.env.FLOW_DIAG_HOME = path.join(tmp, "home");
  project = path.join(tmp, "shop");
  await mkdir(project);
  const written = await writeMap(project, sampleMap());
  assert.ok(written.ok);
  server = await startServer({ port: 0, uiDir: null });
});

after(async () => {
  await server.close();
  await rm(tmp, { recursive: true, force: true });
});

describe("viewer server", () => {
  it("answers health checks", async () => {
    const res = await fetch(`${server.url}/api/health`);
    const body = (await res.json()) as { ok: boolean; name: string };
    assert.equal(res.status, 200);
    assert.equal(body.name, "flow-diag");
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  });

  it("rejects requests for a foreign Host (DNS rebinding)", async () => {
    const res = await raw("GET", "/api/projects", { Host: `evil.example:${server.port}` });
    assert.equal(res.status, 421);
  });

  it("registers a project through focus and serves its map", async () => {
    const focus = await fetch(`${server.url}/api/focus`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectDir: project, flowId: "checkout" }),
    });
    assert.equal(focus.status, 200);
    const focusBody = (await focus.json()) as { projectId: string };
    assert.equal(focusBody.projectId, projectId(project));

    const list = (await (await fetch(`${server.url}/api/projects`)).json()) as {
      projects: Array<{ id: string; status: string; modules: number }>;
    };
    assert.equal(list.projects.length, 1);
    assert.equal(list.projects[0]!.status, "ok");
    assert.equal(list.projects[0]!.modules, 11);

    const map = (await (await fetch(`${server.url}/api/map/${focusBody.projectId}`)).json()) as {
      status: string;
      map: { modules: unknown[] };
    };
    assert.equal(map.status, "ok");
    assert.equal(map.map.modules.length, 4);
  });

  it("passes a v2 focus (view, id, level) to the open tabs, and rejects bad values", async () => {
    const post = (body: unknown) =>
      fetch(`${server.url}/api/focus`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const ok = (await (await post({ projectDir: project, view: "architecture", id: "api", level: 2 })).json()) as Record<string, unknown>;
    assert.deepEqual([ok.view, ok.id, ok.level], ["architecture", "api", 2]);
    assert.equal((await post({ projectDir: project, view: "map" })).status, 400);
    assert.equal((await post({ projectDir: project, level: 7 })).status, 400);
  });

  it("requires JSON and same origin for writes", async () => {
    const form = await raw("POST", "/api/focus", { "Content-Type": "text/plain" }, "{}");
    assert.equal(form.status, 415);
    const cross = await raw(
      "POST",
      "/api/focus",
      { "Content-Type": "application/json", Origin: "https://evil.example" },
      JSON.stringify({ projectDir: project }),
    );
    assert.equal(cross.status, 403);
    const del = await raw("DELETE", `/api/projects/${projectId(project)}`, { Origin: "https://evil.example" });
    assert.equal(del.status, 403);
  });

  it("returns 404 for unknown projects and routes", async () => {
    assert.equal((await fetch(`${server.url}/api/map/doesnotexist`)).status, 404);
    assert.equal((await fetch(`${server.url}/api/nope`)).status, 404);
  });

  it("streams a hello event to subscribers", async () => {
    const controller = new AbortController();
    const res = await fetch(`${server.url}/api/events`, { signal: controller.signal });
    assert.equal(res.headers.get("content-type")?.startsWith("text/event-stream"), true);
    const reader = res.body!.getReader();
    const { value } = await reader.read();
    assert.match(new TextDecoder().decode(value), /event: hello/);
    controller.abort();
  });
});

describe("refs and compare", () => {
  const id = () => projectId(project);
  const post = (body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${server.url}/api/compare/${id()}`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });

  it("reports stale code references (the sample's files do not exist)", async () => {
    const res = await fetch(`${server.url}/api/refs/${id()}`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { checked: number; stale: Array<{ where: string; ref: string; problem: string }> };
    assert.ok(body.checked > 5);
    assert.ok(body.stale.some((s) => s.ref === "server/routes.ts:10" && s.problem === "file not found"));
    const again = (await (await fetch(`${server.url}/api/refs/${id()}`)).json()) as { checked: number };
    assert.equal(again.checked, body.checked);
  });

  it("parses an uploaded map (v1 maps are upgraded) and rejects bad ones readably", async () => {
    const ok = await post({ source: "file", name: "old.json", content: JSON.stringify(sampleMapV1()) });
    assert.equal(ok.status, 200);
    const body = (await ok.json()) as { label: string; before: { schemaVersion: number; traces: unknown[] } };
    assert.equal(body.label, "old.json");
    assert.equal(body.before.schemaVersion, 2);
    assert.equal(body.before.traces.length, 1);
    const bad = await post({ source: "file", name: "x.json", content: "{nope" });
    assert.equal(bad.status, 422);
    assert.match(((await bad.json()) as { error: string }).error, /not valid JSON/);
    assert.equal((await post({ source: "nope" })).status, 400);
  });

  it("explains when there is no git history, and refuses odd revisions and other origins", async () => {
    const res = await post({ source: "git", ref: "HEAD" });
    assert.equal(res.status, 422);
    assert.match(((await res.json()) as { error: string }).error, /^No map at HEAD/);
    const odd = await post({ source: "git", ref: "--output=x" });
    assert.equal(odd.status, 422);
    assert.match(((await odd.json()) as { error: string }).error, /Not a git revision/);
    assert.equal((await post({ source: "git" }, { Origin: "http://evil.example" })).status, 403);
  });
});

describe("static UI", () => {
  it("refuses path traversal", async () => {
    const uiDir = path.join(tmp, "ui");
    await mkdir(uiDir);
    const { writeFile } = await import("node:fs/promises");
    await writeFile(path.join(uiDir, "index.html"), "<!doctype html><title>ok</title>");
    const ui = await startServer({ port: 0, uiDir });
    try {
      const traversal = await new Promise<number>((resolve, reject) => {
        const req = http.request(
          { host: "127.0.0.1", port: ui.port, path: "/..%2f..%2fsecret.txt" },
          (res) => {
            res.resume();
            resolve(res.statusCode ?? 0);
          },
        );
        req.on("error", reject);
        req.end();
      });
      assert.equal(traversal, 403);
      const page = await fetch(`${ui.url}/some/route`);
      assert.equal(page.status, 200);
      assert.match(page.headers.get("content-security-policy") ?? "", /default-src 'self'/);
      assert.match(await page.text(), /<title>ok<\/title>/);
    } finally {
      await ui.close();
    }
  });

  it("answers what changed, plans repairs, and shows code only to its own page", async () => {
    await registerProject(project);
    const id = projectId(project);
    const changes = (await (await fetch(`${server.url}/api/changes/${id}`)).json()) as { tracked: boolean; why?: string };
    assert.ok(changes.tracked || changes.why);
    const plan = (await (await fetch(`${server.url}/api/refresh/${id}`)).json()) as { modifiedAt: string; moves: unknown[] };
    assert.ok(Array.isArray(plan.moves));
    const post = (body: object, headers: Record<string, string> = {}) =>
      raw("POST", `/api/refresh/${id}`, { host: `127.0.0.1:${server.port}`, "content-type": "application/json", ...headers }, JSON.stringify(body));
    assert.equal((await post({ modifiedAt: "old", count: 0 })).status, 409);
    assert.equal((await post({ modifiedAt: plan.modifiedAt, count: 0 }, { origin: "http://evil.example" })).status, 403);
    const host = { host: `127.0.0.1:${server.port}` };
    assert.equal((await raw("GET", `/api/code/${id}?ref=package.json`, host)).status, 404);
    assert.equal((await raw("GET", `/api/code/${id}?ref=package.json`, { ...host, "sec-fetch-site": "cross-site" })).status, 403);
    assert.equal((await raw("GET", `/api/code/${id}`, host)).status, 400);
  });
});

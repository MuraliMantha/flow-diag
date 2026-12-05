import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import {
  forgetProject,
  listProjects,
  mapPath,
  projectId,
  readMap,
  registerProject,
  resolveProjectRoot,
  writeMap,
} from "../src/store.js";
import { sampleMap, sampleMapV1 } from "./fixtures.js";

let tmp: string;
let project: string;

before(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "flow-diag-store-"));
  process.env.FLOW_DIAG_HOME = path.join(tmp, "home");
  project = path.join(tmp, "project");
  await mkdir(project);
});

after(async () => {
  await rm(tmp, { recursive: true, force: true });
});

describe("map files", () => {
  it("reports a missing map", async () => {
    const result = await readMap(project);
    assert.equal(result.status, "missing");
  });

  it("writes, stamps and reads back a valid map, leaving no temp files", async () => {
    const written = await writeMap(project, sampleMap(), "test");
    assert.ok(written.ok);
    const read = await readMap(project);
    assert.equal(read.status, "ok");
    assert.ok(read.status === "ok" && read.map.generatedAt && read.map.generator === "test");
    const files = await readdir(path.dirname(mapPath(project)));
    assert.deepEqual(files, ["map.json"]);
    assert.ok((await readFile(mapPath(project), "utf8")).endsWith("}\n"));
  });

  it("adds schemaVersion when the caller leaves it out", async () => {
    const { schemaVersion: _v, ...rest } = sampleMap();
    const written = await writeMap(project, rest);
    assert.ok(written.ok);
  });

  it("refuses an invalid map and keeps the previous file", async () => {
    const before = await readFile(mapPath(project), "utf8");
    const bad = sampleMap();
    bad.traces[0]!.steps[0]!.to = "nope";
    const written = await writeMap(project, bad);
    assert.equal(written.ok, false);
    assert.equal(await readFile(mapPath(project), "utf8"), before);
  });

  it("reads a v1 file as v2 and reports the migration, without rewriting it", async () => {
    const old = path.join(tmp, "v1");
    await mkdir(path.join(old, ".flow-diag"), { recursive: true });
    const raw = JSON.stringify(sampleMapV1());
    await writeFile(mapPath(old), raw, "utf8");
    const result = await readMap(old);
    assert.ok(result.status === "ok" && result.map.schemaVersion === 2 && result.migrated?.from === 1);
    assert.equal(await readFile(mapPath(old), "utf8"), raw);
  });

  it("skips the write when nothing changed", async () => {
    const read = await readMap(project);
    assert.ok(read.status === "ok");
    const before = await readFile(mapPath(project), "utf8");
    const again = await writeMap(project, read.map, "other-generator");
    assert.ok(again.ok && again.changed === false);
    assert.equal(await readFile(mapPath(project), "utf8"), before);
  });

  it("reports a corrupt file as invalid rather than throwing", async () => {
    const other = path.join(tmp, "corrupt");
    await mkdir(path.join(other, ".flow-diag"), { recursive: true });
    await writeFile(mapPath(other), "{ not json", "utf8");
    const result = await readMap(other);
    assert.equal(result.status, "invalid");
  });
});

describe("project registry", () => {
  it("registers idempotently and forgets", async () => {
    const a = await registerProject(project, "Shop");
    const b = await registerProject(project);
    assert.equal(a.id, b.id);
    assert.equal(b.name, "Shop");
    assert.equal((await listProjects()).length, 1);
    assert.equal(a.id, projectId(project));
    assert.equal(await forgetProject(a.id), true);
    assert.equal((await listProjects()).length, 0);
    assert.equal(await forgetProject(a.id), false);
  });
});

describe("resolveProjectRoot", () => {
  it("prefers the explicit path and rejects relative or missing ones", async () => {
    assert.equal(await resolveProjectRoot(project), path.resolve(project));
    await assert.rejects(resolveProjectRoot("relative/dir"), /absolute/);
    await assert.rejects(resolveProjectRoot(path.join(tmp, "missing")), /does not exist/);
  });

  it("falls back to FLOW_DIAG_PROJECT_DIR", async () => {
    process.env.FLOW_DIAG_PROJECT_DIR = project;
    try {
      assert.equal(await resolveProjectRoot(), path.resolve(project));
    } finally {
      delete process.env.FLOW_DIAG_PROJECT_DIR;
    }
  });
});

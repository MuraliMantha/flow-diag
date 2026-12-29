import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { markChecked } from "../src/changes.js";
import { parseMapText, readGitMap } from "../src/export.js";
import { validateMap, type FlowMap } from "../src/shared/schema.js";
import { fromFiles, inOrder, toFiles } from "../src/split.js";
import { listBackups, mapPath, mapStamp, readMap, readMapFile, restoreBackup, serialiseMap, storeAs, withMap, writeMap } from "../src/store.js";
import { bigMap } from "./big-map.js";
import { sampleMap } from "./fixtures.js";

let tmp: string;
before(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "flow-split-"));
  process.env.FLOW_DIAG_HOME = path.join(tmp, "home");
});
after(() => rm(tmp, { recursive: true, force: true }));

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const dirOf = (root: string) => path.dirname(mapPath(root));

async function project(map: FlowMap = sampleMap(), split = true): Promise<string> {
  const root = await mkdtemp(path.join(tmp, "p-"));
  await mkdir(dirOf(root), { recursive: true });
  await writeFile(mapPath(root), serialiseMap(map));
  if (split) assert.equal(await storeAs(root, "split"), "done");
  return root;
}
async function load(root: string): Promise<FlowMap> {
  const r = await readMap(root);
  assert.ok(r.status === "ok", JSON.stringify(r));
  return r.map;
}
const save = (root: string, change: (m: FlowMap) => void) =>
  withMap(root, async () => {
    const m = await load(root);
    change(m);
    const r = await writeMap(root, m);
    assert.ok(r.ok, JSON.stringify(r));
  });
const same = (a: FlowMap, b: FlowMap) => {
  const bare = ({ generatedAt: _g, generator: _w, ...m }: FlowMap) => inOrder(m as FlowMap);
  assert.deepEqual(bare(a), bare(b));
};

describe("a map stored as many files", () => {
  it("is the same map there and back, also a big one", async () => {
    for (const m of [sampleMap(), bigMap()]) {
      const whole = validateMap(m);
      assert.ok(whole.ok);
      const checked = await markChecked(tmp, whole.map, whole.map.traces.slice(0, 3).map((t) => t.id));
      const r = fromFiles(toFiles(checked));
      assert.ok(r.ok, JSON.stringify(r));
      same(r.map, checked);
      assert.deepEqual([...toFiles(r.map)], [...toFiles(checked)], "same map, same files");
      const root = await project(checked);
      same(await load(root), checked);
      assert.equal(await storeAs(root, "split"), "already");
      assert.equal(await storeAs(root, "one"), "done");
      same(await load(root), checked);
      assert.deepEqual((await readdir(dirOf(root))).sort(), ["local", "map.json"]);
    }
  });

  it("gives names that every system accepts, and keeps areas apart", () => {
    const m = sampleMap();
    m.traces = ["con", "aux", "com1", "normal"].map((id) => ({ ...m.traces[0]!, id, entry: undefined, covers: [] }));
    m.processes = [];
    m.inventory = ["A b", "a/b", "a-b", "../x", "Ünï"].map((area, i) => ({ kind: "other" as const, name: `n${i}`, area }));
    const files = toFiles(m);
    const names = [...files.keys()];
    assert.ok(names.includes("code-paths/_con.json") && names.includes("code-paths/normal.json"));
    assert.equal(names.filter((n) => n.startsWith("entry-points/")).length, 5);
    assert.equal(new Set(names.map((n) => n.toLowerCase())).size, names.length);
    for (const n of names) assert.match(n, /^(?:[a-z-]+\/)?[a-z0-9_-]+\.json$/);
    const r = fromFiles(files);
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal(r.map.inventory.length, 5);
  });

  it("changes only the file that changed, and removes what is gone", async () => {
    const root = await project();
    const times = async () => Object.fromEntries(await Promise.all([...toFiles(await load(root)).keys()].map(async (n) => [n, (await stat(path.join(dirOf(root), n))).mtimeMs])));
    const was = await times();
    const stamp = await mapStamp(root);
    await new Promise((r) => setTimeout(r, 20));
    await save(root, (m) => (m.traces.find((t) => t.id === "checkout")!.name = "Another name"));
    const now = await times();
    assert.deepEqual(Object.keys(now).filter((n) => now[n] !== was[n]), ["code-paths/checkout.json"]);
    assert.notEqual(await mapStamp(root), stamp, "the viewer notices");
    await save(root, (m) => (m.processes = []));
    assert.equal((await load(root)).processes.length, 0);
    assert.deepEqual(await readdir(path.join(dirOf(root), "journeys")), []);
  });

  it("merges two branches that changed different things, without conflicts", async () => {
    const root = await project();
    git(root, "init", "-q", "-b", "main");
    await mkdir(path.join(root, "server"), { recursive: true });
    await writeFile(path.join(root, "server/a.ts"), "a\n");
    git(root, "add", "-A");
    git(root, "commit", "-qm", "one");
    assert.ok(!git(root, "ls-files").includes("local/"), "nothing personal is committed");
    const branch = async (name: string, trace: string, minutes: number) => {
      git(root, "checkout", "-q", "main");
      git(root, "checkout", "-q", "-b", name);
      await save(root, (m) => {
        m.traces.find((t) => t.id === trace)!.name = `Changed on ${name}`;
        m.checked = { at: new Date(Date.UTC(2026, 0, 1, 0, minutes)).toISOString(), commits: { ".": git(root, "rev-parse", "HEAD").trim() }, prints: { [trace]: "0123456789abcdef" } };
      });
      git(root, "add", "-A");
      git(root, "commit", "-qm", name);
    };
    await branch("one", "checkout", 5);
    await branch("two", "stripe-webhook", 3);
    git(root, "merge", "-q", "-m", "merged", "one");
    const m = await load(root);
    assert.deepEqual(m.traces.map((t) => t.name), ["Changed on one", "Changed on two"]);
    assert.equal(m.checked!.at, "2026-01-01T00:03:00.000Z", "the older check counts");
    assert.deepEqual(Object.keys(m.checked!.prints!), ["checkout", "stripe-webhook"], "both proofs are kept");
    await save(root, (x) => (x.project.description = "after"));
    assert.equal((await readdir(path.join(dirOf(root), "checked"))).length, 1, "the next save tidies up");
    const before = await readGitMap(root, "main");
    assert.equal(before.traces[0]!.name, sampleMap().traces[0]!.name, "reads a split map from git");
  });

  it("says plainly what to do about a merge conflict or a doubled journey", async () => {
    const root = await project();
    const f = path.join(dirOf(root), "journeys", "pay-for-order.json");
    const text = await readFile(f, "utf8");
    await writeFile(path.join(dirOf(root), "journeys", "copy.json"), text);
    let r = await readMap(root);
    assert.ok(r.status === "invalid");
    assert.match(r.errors[0]!, /both describe 'pay-for-order'/);
    await rm(path.join(dirOf(root), "journeys", "copy.json"));
    await writeFile(f, `<<<<<<< HEAD\n${text}=======\n${text}>>>>>>> two\n`);
    r = await readMap(root);
    assert.ok(r.status === "invalid");
    assert.match(r.errors[0]!, /journeys\/pay-for-order\.json: git left a merge conflict/);
    await assert.rejects(storeAs(root, "one"), /left as it is/);
  });

  it("finishes a save that was cut off, and drops one the files moved past", async () => {
    const root = await project();
    const dir = dirOf(root);
    const old = await load(root);
    const next: FlowMap = { ...old, processes: [], project: { name: "Next" }, traces: old.traces.map((t) => ({ ...t, name: `${t.name} 2` })) };
    const { createHash } = await import("node:crypto");
    const hash = (t: string) => createHash("sha1").update(t).digest("hex");
    const [a, b] = [toFiles(old), toFiles(next)];
    const was = Object.fromEntries([...new Set([...a.keys(), ...b.keys()])].filter((n) => a.get(n) !== b.get(n)).map((n) => [n, a.has(n) ? hash(a.get(n)!) : null]));
    const left = path.join(dir, "local", "saving.json");
    const crash = async () => writeFile(left, JSON.stringify({ files: [...b], was }));
    await crash();
    // Half of it reached the disk.
    await writeFile(path.join(dir, "map.json"), b.get("map.json")!);
    assert.equal((await load(root)).project.name, "Next");
    assert.equal((await load(root)).processes.length, 0, "readers see the whole save");
    await save(root, (m) => (m.project.description = "x"));
    await assert.rejects(stat(left));
    assert.deepEqual([(await load(root)).project.name, (await load(root)).processes.length], ["Next", 0]);

    const other = await project();
    await writeFile(path.join(dirOf(other), "local", "saving.json"), JSON.stringify({ files: [...b], was }));
    const f = path.join(dirOf(other), "code-paths", "checkout.json");
    await writeFile(f, (await readFile(f, "utf8")).replace(old.traces[0]!.name, "Pulled from git"));
    assert.equal((await load(other)).traces[0]!.name, "Pulled from git");
    assert.equal((await load(other)).project.name, "Shop");
    await writeFile(path.join(dirOf(other), "local", "saving.json"), "{ half");
    assert.equal((await load(other)).project.name, "Shop");
  });

  it("loses nothing with several programs saving, and readers never see half a map", async () => {
    const root = await project();
    const start = (await load(root)).inventory.length;
    let done = false;
    const reader = (async () => {
      let n = 0;
      for (; !done; n++) await load(root);
      return n;
    })();
    const codes = await Promise.all(
      Array.from({ length: 5 }, (_, i) => new Promise<number | null>((ok) => {
        spawn(process.execPath, ["--import", "tsx", path.join(import.meta.dirname, "save-worker.ts"), root, `w${i}`, "4"], { stdio: ["ignore", "ignore", "inherit"] }).on("close", ok);
      })),
    );
    done = true;
    assert.deepEqual(codes, Array(5).fill(0));
    assert.ok((await reader) > 3);
    assert.equal((await load(root)).inventory.length, start + 20);
    assert.deepEqual((await readdir(path.join(dirOf(root), "local"))).filter((n) => n.startsWith("saving")), []);
  });

  it("keeps whole maps as earlier versions, and brings them back", async () => {
    const root = await project();
    await save(root, (m) => (m.project.name = "Second"));
    const list = await listBackups(root);
    assert.ok(list.length >= 1);
    await restoreBackup(root, list[0]!);
    const r = await readMap(root);
    assert.ok(r.status === "ok" && r.split);
    assert.equal(r.map.project.name, "Shop");
  });

  it("does not overwrite files that are already there, and explains an index on its own", async () => {
    const root = await project(sampleMap(), false);
    await mkdir(path.join(dirOf(root), "journeys"));
    await writeFile(path.join(dirOf(root), "journeys", "mine.json"), "{}");
    await assert.rejects(storeAs(root, "split"), /in the way[\s\S]*mine\.json/);
    assert.equal(await readFile(path.join(dirOf(root), "journeys", "mine.json"), "utf8"), "{}");
    const split = await project();
    assert.throws(() => parseMapText("x", "a"), /./);
    assert.throws(() => parseMapText(toFiles(sampleMap()).get("map.json")!, "map.json"), /only the index/);
    const r = await readMapFile(mapPath(split));
    assert.ok(r.ok && r.split);
  });
});

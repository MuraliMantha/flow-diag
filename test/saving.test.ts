import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { withLock } from "../src/lock.js";
import { listBackups, MapChangedError, mapPath, readMap, restoreBackup, serialiseMap, withMap, writeMap } from "../src/store.js";
import { sampleMap } from "./fixtures.js";

let tmp: string;
before(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "flow-diag-saving-"));
  process.env.FLOW_DIAG_HOME = path.join(tmp, "home");
});
after(() => rm(tmp, { recursive: true, force: true }));

async function project(name: string): Promise<string> {
  const root = path.join(tmp, name);
  await mkdir(path.join(root, ".flow-diag"), { recursive: true });
  await writeFile(mapPath(root), serialiseMap(sampleMap()));
  return root;
}
const named = (name: string) => ({ ...sampleMap(), project: { name } });
const nameOf = async (root: string) => {
  const r = await readMap(root);
  return r.status === "ok" ? r.map.project.name : r.status;
};

describe("saving with several programs at once", () => {
  it("loses nothing", async () => {
    const root = await project("many");
    const start = sampleMap().inventory.length;
    const each = Number(process.env.FLOW_DIAG_SAVES ?? 8);
    const workers = 10;
    const codes = await Promise.all(
      Array.from({ length: workers }, (_, i) => new Promise<number | null>((done) => {
        spawn(process.execPath, ["--import", "tsx", path.join(import.meta.dirname, "save-worker.ts"), root, `w${i}`, String(each)], { stdio: ["ignore", "ignore", "inherit"] }).on("close", done);
      })),
    );
    assert.deepEqual(codes, Array(workers).fill(0));
    const r = await readMap(root);
    assert.equal(r.status === "ok" && r.map.inventory.length, start + workers * each);
    assert.deepEqual((await readdir(path.dirname(mapPath(root)))).sort(), ["local", "map.json"], "no leftovers");
  });

  it("runs one at a time inside a program too, and goes on after an error", async () => {
    const file = path.join(tmp, "q.lock");
    let inside = 0;
    const work = async (i: number) => {
      assert.equal(++inside, 1);
      await new Promise((r) => setTimeout(r, 2));
      inside--;
      if (i === 3) throw new Error("three");
      return i;
    };
    const all = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => withLock(file, () => work(i))));
    assert.deepEqual(all.filter((r) => r.status === "rejected").length, 1);
  });

  it("clears a lock left behind by a crash, but waits for a living one", async () => {
    const file = path.join(tmp, "old.lock");
    await writeFile(file, "1 gone");
    await assert.rejects(withLock(file, async () => 1, { waitMs: 150 }), /too long/);
    await utimes(file, new Date(0), new Date(0));
    const order: number[] = [];
    await Promise.all([1, 2, 3].map((n) => withLock(file, async () => void order.push(n))));
    assert.deepEqual(order, [1, 2, 3]);
  });

  it("notices an edit by a program that does not take the lock", async () => {
    const root = await project("editor");
    const seen = await readMap(root);
    await writeFile(mapPath(root), serialiseMap(named("By hand")));
    await assert.rejects(writeMap(root, named("Tool"), "t", seen), MapChangedError);
    assert.equal(await nameOf(root), "By hand");
  });
});

describe("going back", () => {
  it("keeps what was replaced, restores it, and can undo the undo", async () => {
    const root = await project("undo");
    const first = await nameOf(root);
    await withMap(root, () => writeMap(root, named("Second")));
    await withMap(root, () => writeMap(root, named("Second")));
    assert.equal((await listBackups(root)).length, 1, "an identical save keeps nothing");
    await restoreBackup(root, (await listBackups(root))[0]!);
    assert.equal(await nameOf(root), first);
    await restoreBackup(root, (await listBackups(root))[0]!);
    assert.equal(await nameOf(root), "Second");
    assert.equal(await readFile(path.join(root, ".flow-diag", "local", ".gitignore"), "utf8"), "*\n");
  });
  it("keeps the last 20, and also saves a broken file", async () => {
    const root = await project("full");
    for (let i = 0; i < 24; i++) await writeMap(root, named(`v${i}`));
    assert.ok((await listBackups(root)).length <= 21);
    await writeFile(mapPath(root), "{ broken");
    await restoreBackup(root, (await listBackups(root))[0]!);
    assert.equal(await nameOf(root), "v22");
  });
});

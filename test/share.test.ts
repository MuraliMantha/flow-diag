import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { pageFor, publish } from "../src/publish.js";
import { publicMap, shareFindings } from "../src/shared/public.js";
import { validateMap } from "../src/shared/schema.js";
import { bigMap } from "./big-map.js";
import { sampleMap } from "./fixtures.js";

let tmp: string;
before(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "flow-share-"));
  await writeFile(path.join(tmp, "share.js"), "console.log('</script><!--')");
  await writeFile(path.join(tmp, "share.css"), "body{}");
});
after(() => rm(tmp, { recursive: true, force: true }));

describe("a page to share", () => {
  it("holds no code, files, addresses or internal ids", () => {
    const m = sampleMap();
    m.project.repoUrl = "https://git.example.com/shop";
    m.project.ignore = ["hidden/**"];
    const out = JSON.stringify(publicMap(m));
    for (const s of ["server/", ".ts", "OrderRepo", "OrdersController", "/api/", "/webhooks", "git.example.com", "hidden", "Express", "BullMQ", "Vercel", "order-service", "stripe-webhook", "send_receipt"]) assert.ok(!out.includes(s), s);
    assert.ok(out.includes("Customer pays for an order"));
  });
  it("still fits together", () => {
    for (const m of [sampleMap(), bigMap()]) {
      const r = validateMap(publicMap(m));
      assert.ok(r.ok, JSON.stringify(r).slice(0, 600));
      assert.equal(r.map.processes.length, m.processes.length);
    }
    const m = sampleMap();
    m.processes.push({ ...m.processes[0]!, id: "again" });
    assert.deepEqual(publicMap(m).processes.map((p) => p.id), ["customer-pays-for-an-order", "customer-pays-for-an-order-2"]);
  });
  it("finds keys, internal addresses and personal data, and never shows a key", async () => {
    const m = sampleMap();
    assert.deepEqual(shareFindings(publicMap(m)), []);
    const key = ["ghp", "a1B2".repeat(8)].join("_");
    const cases: Array<[string, string, boolean]> = [
      [key, "an access key", true],
      [`The password is ${"hunter"}2hunter2`, "a password or key", true],
      ["postgres://shop:pw@db/shop", "an address with a password", true],
      ["Runs on 10.0.4.12 at night", "an internal address", false],
      ["Open db.shop.internal first", "an internal address", false],
      ["Ask ann.lee@example.com about it", "an email address", false],
      ["Call +31 20 123 4567 to stop it", "a phone number", false],
    ];
    for (const [text, what, secret] of cases) {
      const x = sampleMap();
      x.processes[0]!.nodes[1]!.detail = text;
      const f = shareFindings(publicMap(x));
      assert.deepEqual(f.map((y) => [y.what, !!y.secret]), [[what, secret]], text);
      if (secret) assert.ok(f[0]!.shown.length <= 7);
      const out = path.join(tmp, "blocked.html");
      assert.equal((await publish(tmp, x, { out, uiDir: tmp })).file, undefined);
      assert.equal((await publish(tmp, x, { out, uiDir: tmp, anyway: true })).file, secret ? undefined : out);
    }
    for (const fine of ["Refunds within 14 days, up to 2000 euro", "Orders from 2026-01-01 10:30", "The password must have 8 characters", "The secret link works once"]) {
      const x = sampleMap();
      x.processes[0]!.nodes[1]!.detail = fine;
      assert.deepEqual(shareFindings(publicMap(x)), [], fine);
    }
  });
  it("is one closed page: only its own script runs, and text cannot become markup", async () => {
    const m = sampleMap();
    m.project.name = "</script><script>alert(1)</script>";
    const page = pageFor(publicMap(m), "var a='</script>';", "a{}");
    assert.equal(page.match(/<script/g)!.length, 2);
    const script = page.match(/<script>([\s\S]*?)<\/script>/)![1]!;
    assert.ok(page.includes(`sha256-${createHash("sha256").update(script).digest("base64")}`));
    assert.match(page, /default-src 'none'/);
    const r = await publish(tmp, sampleMap(), { out: path.join(tmp, "a", "b.html"), uiDir: tmp });
    assert.match(await readFile(r.file!, "utf8"), /<title>Shop<\/title>/);
  });
});

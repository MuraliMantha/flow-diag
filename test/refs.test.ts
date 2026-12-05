import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { checkRefs, parseRef, symbolsIn } from "../src/refs.js";
import { sampleMap } from "./fixtures.js";

let root: string;

const lines = (n: number, at: Record<number, string> = {}) =>
  Array.from({ length: n }, (_, i) => at[i + 1] ?? `// line ${i + 1}`).join("\n");

before(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "flow-diag-refs-"));
  const files: Record<string, string> = {
    "web/src/checkout.tsx": lines(60, { 40: "export function CheckoutButton() { startCheckout() }" }),
    "server/orders/controller.ts": lines(30, { 12: "  create(req) { // OrdersController.create" }),
    "server/orders/repo.ts": lines(40, { 8: "  insert(order) { OrderRepo }", 30: "  markPaid(id) { OrderRepo.markPaid }" }),
    // createSession moved from line 20 to line 95.
    "server/payments/stripe.ts": lines(120, { 95: "export async function createSession() { Payments }" }),
    "server/payments/webhook.ts": lines(50, { 15: "class StripeWebhook { handle() {} }", 40: "receiptsQueue.add('send_receipt')" }),
    "server/jobs/receipts.ts": lines(10, { 5: "export const sendReceipt = async () => {}" }),
    "server/routes.ts": lines(40),
  };
  for (const [rel, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await writeFile(path.join(root, rel), content);
  }
  await mkdir(path.join(root, "server/products"), { recursive: true });
});

after(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("check_refs", () => {
  it("parses path, line and range", () => {
    assert.deepEqual(parseRef("a/b.ts:12-20"), { file: "a/b.ts", line: 12, end: 20 });
    assert.deepEqual(parseRef("apps/billing"), { file: "apps/billing" });
  });

  it("finds code names in prose", () => {
    assert.deepEqual(symbolsIn("OrderRepo.markPaid stores it; calls send_receipt then retries"), ["OrderRepo", "markPaid", "send_receipt"]);
  });

  it("accepts a map whose references are all current", async () => {
    const map = sampleMap();
    map.traces[0]!.steps[3]!.code = ["server/payments/stripe.ts:95"];
    const report = await checkRefs(root, map);
    assert.deepEqual(report.stale, []);
    assert.ok(report.checked > 10);
  });

  it("reports missing files, lines past the end, and moved symbols with the new line", async () => {
    const map = sampleMap();
    map.traces[0]!.steps[3]!.action = "Payments.createSession asks Stripe for a hosted page";
    map.modules[3]!.paths = ["server/catalog"];
    map.traces[0]!.steps[0]!.code = ["web/src/checkout.tsx:400"];
    const report = await checkRefs(root, map);
    const by = Object.fromEntries(report.stale.map((s) => [s.ref, s]));
    assert.equal(by["server/catalog"]?.problem, "file not found");
    assert.match(by["web/src/checkout.tsx:400"]!.problem, /past the end of the file \(60 lines\)/);
    assert.equal(by["web/src/checkout.tsx:400"]!.suggestion, "web/src/checkout.tsx:40");
    assert.match(by["server/payments/stripe.ts:20"]!.problem, /within 30 lines of line 20/);
    assert.equal(by["server/payments/stripe.ts:20"]!.suggestion, "server/payments/stripe.ts:95");
  });

  it("says when no referenced file exists at all (the map is read without its code)", async () => {
    const report = await checkRefs(path.join(root, "nowhere"), sampleMap());
    assert.equal(report.noSource, true);
    assert.equal(report.stale.length, report.checked);
    assert.equal((await checkRefs(root, sampleMap())).noSource, false);
  });

  it("refuses references outside the project", async () => {
    const map = sampleMap();
    map.containers[0]!.paths = ["../secrets.txt"];
    const report = await checkRefs(root, map);
    assert.ok(report.stale.some((s) => s.ref === "../secrets.txt" && /outside the project/.test(s.problem)));
  });
});

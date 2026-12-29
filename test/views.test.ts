import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import type { FlowMap } from "../src/shared/schema.js";
import { businessStepsFor, sequenceLayout } from "../src/shared/sequence.js";
import { failurePaths, foldText, happyPath, sidePaths, unfoldFor, playPath, processesUsingTrace, swimlaneLayout, type SwimlaneLayout } from "../src/shared/swimlane.js";
import { bigMap } from "./big-map.js";
import { clone, sampleMap } from "./fixtures.js";

const shop = JSON.parse(readFileSync(new URL("../examples/shop/.flow-diag/map.json", import.meta.url), "utf8")) as FlowMap;
const trace = (m: FlowMap, id: string) => m.traces.find((t) => t.id === id)!;
const proc = (m: FlowMap, id: string) => m.processes.find((p) => p.id === id)!;

describe("sequence layout", () => {
  const map = sampleMap();

  it("orders callers first, the system in the middle and third parties outside the boundary", () => {
    const l = sequenceLayout(map, trace(map, "stripe-webhook"));
    assert.deepEqual(
      l.participants.map((p) => p.id),
      ["payments", "postgres", "redis", "receipts", "stripe-events", "ses"],
    );
    const outside = l.participants.filter((p) => p.external).map((p) => p.id);
    assert.deepEqual(outside, ["stripe-events", "ses"]);
    assert.ok(l.boundary);
    for (const p of l.participants) {
      const inside: boolean = p.x > l.boundary!.x0 && p.x < l.boundary!.x1;
      assert.equal(inside, !p.external, `${p.id} ${inside ? "inside" : "outside"} the boundary`);
    }
  });

  it("people start on the left", () => {
    const l = sequenceLayout(map, trace(map, "checkout"));
    assert.equal(l.participants[0]!.id, "customer");
    assert.equal(l.participants.at(-1)!.id, "stripe");
  });

  it("puts a 'later' break before async steps (not before the first) and draws returns", () => {
    const l = sequenceLayout(map, trace(map, "stripe-webhook"));
    assert.deepEqual(l.rows.filter((r) => r.type === "break").map((r) => (r as { before: number }).before), [3, 4]);
    const first = l.rows.find((r) => r.type === "step" && r.n === 1);
    assert.ok(first && first.type === "step" && first.async && first.kind === "webhook");
    const c = sequenceLayout(map, trace(map, "checkout"));
    const ret = c.rows.filter((r) => r.type === "return");
    assert.deepEqual(ret.map((r) => (r as { n: number }).n), [2, 4]);
    const r2 = ret[0] as { x1: number; x2: number };
    const s2 = c.rows.find((r) => r.type === "step" && r.n === 2) as { x1: number; x2: number };
    assert.equal(r2.x1, s2.x2);
    assert.equal(r2.x2, s2.x1);
  });

  it("marks likely steps, self-calls and conditions; rows only go down", () => {
    const m = clone(map);
    const t = trace(m, "checkout");
    t.steps.push({ from: "order-service", to: "order-service", kind: "call", async: false, label: "recalculate", action: "Totals are recomputed.", confidence: "likely", condition: "coupon applied" });
    t.steps.push({ from: "order-service", to: "postgres", kind: "db", async: false, label: "coupon use", action: "Coupon use stored.", confidence: "verified", condition: "coupon applied" });
    const l = sequenceLayout(m, t);
    const self = l.rows.find((r) => r.type === "step" && r.n === 5);
    assert.ok(self && self.type === "step" && self.self && self.likely);
    assert.equal(l.frames.length, 1);
    assert.deepEqual(l.frames[0]!.steps, [5, 6]);
    assert.equal(l.frames[0]!.label, "coupon applied");
    let y = 0;
    for (const r of l.rows) {
      assert.ok(r.y > y, "rows go down");
      y = r.y;
    }
    assert.ok(l.height > y);
    assert.deepEqual(Object.keys(l.stepTop).map(Number), [1, 2, 3, 4, 5, 6]);
  });

  it("lists the business steps a trace step implements", () => {
    assert.deepEqual(businessStepsFor(map, "stripe-webhook", 4).map((b) => b.node), ["receipt"]);
    assert.deepEqual(businessStepsFor(map, "checkout", 3), []);
  });

  it("shop: the Stripe webhook renders with Stripe outside and an async break before the notification", () => {
    const t = trace(shop, "stripe-payment-webhook");
    const l = sequenceLayout(shop, t);
    const stripe = l.participants.find((p) => p.id === "stripe-events")!;
    assert.ok(stripe.external && l.boundary && stripe.x > l.boundary.x1);
    assert.deepEqual(l.rows.filter((r) => r.type === "break").map((r) => (r as { before: number }).before), [3]);
  });
});

/** Lines that pass through the inside of a box. */
function throughBoxes(l: SwimlaneLayout): string[] {
  const out: string[] = [];
  for (const e of l.edges)
    for (let i = 1; i < e.points.length; i++) {
      const [a, b] = [e.points[i - 1]!, e.points[i]!];
      for (const n of l.nodes)
        if (Math.max(a.x, b.x) > n.x - n.w / 2 + 1 && Math.min(a.x, b.x) < n.x + n.w / 2 - 1 && Math.max(a.y, b.y) > n.y - n.h / 2 + 1 && Math.min(a.y, b.y) < n.y + n.h / 2 - 1) out.push(`${e.id} through ${n.id}`);
    }
  return out;
}

describe("code path text", () => {
  it("says the plain sentence first with the code name under it, and never breaks a word of a column title", () => {
    const m = bigMap();
    for (const t of m.traces.slice(0, 40)) {
      const l = sequenceLayout(m, t, 1000);
      for (const p of l.participants) {
        assert.equal(p.lines.join(" "), p.name);
        assert.ok(Math.max(...p.lines.map((x) => x.length)) * 7.4 <= l.colWidth - 16 - (l.icons ? 60 : 22), `${p.name} fits ${l.colWidth}`);
        assert.ok(p.lines.length * 17 + p.subLines.length * 14 <= l.headerHeight - 12);
      }
      let last = 0;
      for (const r of l.rows) {
        if (r.type !== "step") { last = r.y; continue; }
        const s = t.steps[r.n - 1]!;
        assert.equal(r.lines.join(" ").replace(/\s/g, ""), (s.plain ?? s.label).replace(/\s/g, ""));
        assert.equal(r.code.length > 0, !!s.plain);
        assert.ok(r.top >= last, `step ${r.n} of ${t.id} starts below the row before it`);
        last = r.y;
        const w = Math.max(...r.lines.map((x) => x.length)) * 7;
        assert.ok(r.self ? r.tx + w <= l.width : r.tx - w / 2 >= 0 && r.tx + w / 2 <= l.width, "inside the picture");
      }
    }
  });
});

describe("swimlane layout", () => {
  const map = sampleMap();

  it("one lane per actor plus System; the starting actor first, outside parties last", () => {
    const l = swimlaneLayout(map, proc(map, "pay-for-order"));
    assert.deepEqual(l.lanes.map((x) => x.id), ["customer", "system", "stripe-events"]);
    const lane = Object.fromEntries(l.nodes.map((n) => [n.id, n.lane]));
    // 'done' has no actor: it inherits the lane of the node before it.
    assert.equal(lane.done, "system");
    for (const n of l.nodes) {
      const ln = l.lanes.find((x) => x.id === n.lane)!;
      assert.ok(n.x - n.w / 2 >= ln.x && n.x + n.w / 2 <= ln.x + ln.width, `${n.id} sits inside its lane`);
    }
  });

  it("the happy path runs down the page; other branches go beside it", () => {
    const p = proc(map, "pay-for-order");
    const l = swimlaneLayout(map, p);
    assert.deepEqual(l.happyPath, ["start", "pay", "ok", "paid", "receipt", "done"]);
    assert.deepEqual(happyPath(p), l.happyPath);
    const at = Object.fromEntries(l.nodes.map((n) => [n.id, n]));
    for (let i = 1; i < l.happyPath.length; i++) assert.ok(at[l.happyPath[i]!]!.y > at[l.happyPath[i - 1]!]!.y);
    assert.equal(at.unpaid!.row, at.ok!.row + 1);
    const no = l.edges.find((e) => e.to === "unpaid")!;
    assert.equal(no.label, "No");
    assert.equal(no.happy, false);
    assert.equal(l.edges.find((e) => e.to === "paid")!.label, "Yes");
    assert.ok(l.edges.filter((e) => e.happy).length === l.happyPath.length - 1);
  });

  it("no two nodes overlap and everything fits", () => {
    for (const [m, ids] of [
      [map, map.processes.map((p) => p.id)],
      [shop, shop.processes.map((p) => p.id)],
    ] as const) {
      for (const id of ids) {
        const l = swimlaneLayout(m, proc(m, id));
        for (let i = 0; i < l.nodes.length; i++) {
          const a = l.nodes[i]!;
          assert.ok(a.x - a.w / 2 >= 0 && a.y - a.h / 2 >= l.headerHeight && a.x + a.w / 2 <= l.width && a.y + a.h / 2 <= l.height, `${id}/${a.id} fits`);
          for (let j = i + 1; j < l.nodes.length; j++) {
            const b = l.nodes[j]!;
            const apart = Math.abs(a.x - b.x) >= (a.w + b.w) / 2 || Math.abs(a.y - b.y) >= (a.h + b.h) / 2;
            assert.ok(apart, `${id}: ${a.id} and ${b.id} overlap`);
          }
        }
      }
    }
  });

  it("loops back around the boxes, never through them", () => {
    const m = clone(map);
    const p = proc(m, "pay-for-order");
    p.nodes.find((n) => n.id === "unpaid")!.type = "step";
    p.nodes.find((n) => n.id === "unpaid")!.next = ["pay"];
    const l = swimlaneLayout(m, p);
    const back = l.edges.find((e) => e.from === "unpaid" && e.to === "pay")!;
    assert.ok(back.back);
    assert.deepEqual(throughBoxes(l), []);
  });

  it("no line crosses a box and no text is cut, in any example", () => {
    for (const m of [map, shop, bigMap()]) {
      for (const p of m.processes) {
        const l = swimlaneLayout(m, p);
        assert.deepEqual(throughBoxes(l), [], p.id);
        for (const n of l.nodes) {
          assert.equal(n.lines.join(" ").replace(/\s+/g, ""), n.label.replace(/\s+/g, ""));
          assert.ok(n.lines.length * 18 <= n.h, `${p.id}/${n.id} is tall enough for its text`);
        }
      }
    }
  });

  it("folds the ways that only fail, and opens them one step at a time", () => {
    const p = proc(map, "pay-for-order");
    assert.deepEqual([...failurePaths(p)], [["ok", ["unpaid"]]]);
    const folded = swimlaneLayout(map, p, { open: new Set() });
    assert.ok(!folded.nodes.some((n) => n.id === "unpaid"));
    assert.deepEqual(folded.folds.map((f) => [f.from, f.count, f.open]), [["ok", 1, false]]);
    const open = swimlaneLayout(map, p, { open: new Set(["ok"]) });
    assert.ok(open.nodes.some((n) => n.id === "unpaid"));
    assert.equal(open.folds[0]!.open, true);
  });

  it("folds side branches behind the step they leave from, and finds a hidden step", () => {
    const m = clone(map);
    const p = proc(m, "pay-for-order");
    const ok = p.nodes.find((n) => n.id === "ok")!;
    ok.next = [...(ok.next as Array<{ when: string; to: string }>), { when: "By bank", to: "bank" }, { when: "On account", to: "account" }];
    p.nodes.push({ id: "bank", type: "wait", label: "Waits for the bank", next: ["bank-in"] }, { id: "bank-in", type: "decision", label: "Did it arrive?", next: [{ when: "Yes", to: "paid" }, { when: "No", to: "lost" }] }, { id: "lost", type: "failure", label: "Never arrived" }, { id: "account", type: "step", label: "Added to the account", next: ["receipt"] });
    assert.deepEqual([...sidePaths(p)], [["ok", ["bank", "account", "bank-in"]]]);
    const l = swimlaneLayout(m, p, { open: new Set() });
    assert.deepEqual(l.nodes.map((n) => n.id).sort(), [...l.happyPath].sort());
    assert.equal(l.folds.length, 1);
    assert.equal(foldText(l.folds[0]!), "+2 other ways, 1 can fail");
    const open = swimlaneLayout(m, p, { open: new Set(["ok"]) });
    assert.ok(open.nodes.some((n) => n.id === "account") && !open.nodes.some((n) => n.id === "lost"));
    assert.deepEqual(unfoldFor(p, "lost").sort(), ["bank-in", "ok"]);
    assert.ok(swimlaneLayout(m, p, { open: new Set(unfoldFor(p, "lost")) }).nodes.some((n) => n.id === "lost"));
    assert.deepEqual(unfoldFor(p, "paid"), []);
  });

  it("gives every branch of a decision its own exit, and marks where branches rejoin", () => {
    const m = clone(map);
    const p = proc(m, "pay-for-order");
    const ok = p.nodes.find((n) => n.id === "ok")!;
    const more = ["a", "b", "c", "d", "e"];
    ok.next = [...(ok.next as Array<{ when: string; to: string }>), ...more.map((id) => ({ when: `Kind ${id}`, to: id }))];
    p.nodes.push(...more.map((id) => ({ id, type: "step" as const, label: `Handled as ${id}`, next: ["receipt"] })));
    const l = swimlaneLayout(m, p);
    const out = l.edges.filter((e) => e.from === "ok");
    assert.equal(out.length, 7);
    const exits = out.map((e) => e.points[0]!.x).sort((a, b) => a - b);
    for (let i = 1; i < exits.length; i++) assert.ok(exits[i]! - exits[i - 1]! >= 8, `exits ${exits.join(", ")}`);
    // Lines to different steps never lie on each other.
    for (const a of out) for (const b of out) {
      if (a.id >= b.id) continue;
      for (let i = 1; i < a.points.length; i++) for (let j = 1; j < b.points.length; j++) {
        const [p1, p2, q1, q2] = [a.points[i - 1]!, a.points[i]!, b.points[j - 1]!, b.points[j]!];
        if (p1.y !== p2.y || q1.y !== q2.y || Math.abs(p1.y - q1.y) > 2) continue;
        assert.ok(Math.max(p1.x, p2.x) <= Math.min(q1.x, q2.x) || Math.max(q1.x, q2.x) <= Math.min(p1.x, p2.x), `${a.id} and ${b.id} share a strip`);
      }
    }
    assert.ok(l.joins.some((j) => j.to === "receipt"));
    assert.deepEqual(throughBoxes(l), []);
  });

  it("keeps branch labels clear of the buttons that unfold", () => {
    for (const m of [map, shop, bigMap()]) for (const p of m.processes) {
      const l = swimlaneLayout(m, p, { open: new Set() });
      for (const f of l.folds) for (const { id, tag: t } of l.edges) {
        if (!t) continue;
        const clear = t.y - t.h / 2 >= f.y + 24 || t.y + t.h / 2 <= f.y || t.x - t.w / 2 >= f.x || t.x + t.w / 2 <= f.x - 190;
        assert.ok(clear, `${p.id}: the label of ${id} is under the button of ${f.from}`);
      }
    }
  });

  it("never folds a branch that recovers as a failure", () => {
    const m = clone(map);
    const p = proc(m, "pay-for-order");
    p.nodes.find((n) => n.id === "unpaid")!.type = "step";
    p.nodes.find((n) => n.id === "unpaid")!.next = ["pay"];
    assert.equal(failurePaths(p).size, 0);
  });

  it("plays the happy path, or the picked branch", () => {
    const p = proc(map, "pay-for-order");
    assert.deepEqual(playPath(p, {}), ["start", "pay", "ok", "paid", "receipt", "done"]);
    assert.deepEqual(playPath(p, { ok: "unpaid" }), ["start", "pay", "ok", "unpaid"]);
  });

  it("finds the processes that use a trace", () => {
    assert.deepEqual(processesUsingTrace(map, "stripe-webhook").map((p) => p.id), ["pay-for-order"]);
    assert.deepEqual(processesUsingTrace(shop, "stripe-payment-webhook").map((p) => p.id), ["customer-buys"]);
  });

  it("shop: 'Customer buys their cart' has a decision with both branches and links to the webhook trace", () => {
    const p = proc(shop, "customer-buys");
    const l = swimlaneLayout(shop, p);
    assert.deepEqual(l.lanes.map((x) => x.name), ["Customer", "System"]);
    const branches = l.edges.filter((e) => e.from === "paid").map((e) => e.label);
    assert.deepEqual(branches, ["Yes", "No"]);
    const mark = p.nodes.find((n) => n.id === "mark-paid")!;
    assert.deepEqual(mark.implementedBy, [{ trace: "stripe-payment-webhook", steps: [1, 2] }]);
  });
});

describe("trace on the architecture map", () => {
  it("maps each step to its containers-level connection, with step numbers", async () => {
    const { architectureGraph, traceEdgesL1 } = await import("../src/shared/arch.js");
    const map = sampleMap();
    const t = traceEdgesL1(map, "stripe-webhook");
    assert.deepEqual([...t.edges.entries()], [
      ["a:stripe-events>c:api:webhook", [1]],
      ["c:api>c:postgres:db", [2]],
      ["c:api>c:redis:queue", [3]],
      ["c:redis>c:worker:queue", [4]],
      ["c:worker>c:ses:email", [5]],
    ]);
    const ids = new Set(architectureGraph(map, 1).edges.map((e) => e.id));
    for (const id of t.edges.keys()) assert.ok(ids.has(id), `${id} is drawn at L1`);
    assert.equal(t.stepEdge.get(4), "c:redis>c:worker:queue");
  });
});

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { OpError, savePlain, saveProcess, saveTrace } from "../src/ops.js";
import { health } from "../src/shared/health.js";
import { homeRoles } from "../src/shared/home.js";
import { mainRoute, partsPicture } from "../src/shared/parts.js";
import { codeInPlain, jargonIn, plainCoverage, plainTodo, simplify } from "../src/shared/plain.js";
import { failuresAt, readSteps } from "../src/shared/read.js";
import { validateMap, type FlowMap, type Process } from "../src/shared/schema.js";
import { sampleMap } from "./fixtures.js";

const shop = async () => {
  const r = validateMap(JSON.parse(await readFile("examples/shop/.flow-diag/map.json", "utf8")));
  assert.ok(r.ok);
  return (r as { map: FlowMap }).map;
};

describe("plain words", () => {
  it("finds code, and leaves normal text alone", () => {
    for (const t of ["GET /api/users", "calls save_user", "OrderService.create does it", "runs sendMail()", "uses `x`", "see src/a/b.py", "reads OPENAI_API_KEY", "q:email", "getUser"]) assert.ok(codeInPlain(t), t);
    for (const t of ["The server checks the card.", "Yes/no, and/or 24/7", "Paid with PayPal on an iPhone", "Sign-in at 10:30", "Terms: read them", "e.g. a book", "McDonald buys 3 items for $4.50"]) assert.equal(codeInPlain(t), null, t);
    assert.deepEqual(jargonIn("The API queues a payload").map((j) => j.word).sort(), ["API", "payload", "queues"]);
    assert.equal(jargonIn("The server sends an email").length, 0);
  });

  it("shows no code anywhere, whatever the map holds", async () => {
    for (const map of [sampleMap(), await shop()]) {
      const p = simplify(map);
      const texts = [
        p.project.description ?? "",
        ...p.actors.flatMap((a) => [a.name, a.summary]),
        ...p.containers.flatMap((c) => [c.name, c.summary]),
        ...p.domains.map((d) => d.summary),
        ...p.traces.flatMap((t) => t.steps.map((s) => s.label)),
        ...p.processes.flatMap((x) => [x.outcome, x.trigger.description, ...(x.rules ?? []), ...x.nodes.map((n) => n.label)]),
        ...partsPicture(p, true).boxes.flatMap((b) => [b.name, b.text]),
      ];
      assert.deepEqual(texts.filter((t) => codeInPlain(t)), []);
      assert.equal(new Set(p.containers.map((c) => c.name)).size, p.containers.length, "every part has its own name");
      const few = partsPicture(p, false);
      assert.ok(few.boxes.length <= 8);
      const route = mainRoute(few.boxes, few.lines);
      assert.ok(route.length <= 3 && route.every((l) => few.lines.includes(l)));
    }
  });

  it("saves only plain text, refuses code and warns about jargon", () => {
    const map = sampleMap();
    const c = map.containers[0]!;
    assert.throws(() => savePlain(map, { parts: [{ id: c.id, plain: "Calls save_user" }] }), OpError);
    assert.throws(() => savePlain(map, { parts: [{ id: "nope", plain: "Fine words." }] }), /nope/);
    assert.throws(() => savePlain(map, {}), /Nothing to save/);
    const r = savePlain(map, { project: { plain: "A small shop." }, parts: [{ id: c.id, plainName: "Shop", plain: "It handles the webhook." }] });
    assert.ok(r.warnings.some((w) => w.includes("webhook")));
    assert.equal(map.project.plain, undefined, "the map passed in is untouched");
    assert.ok(validateMap(r.map).ok);
    assert.equal(simplify(r.map).containers[0]!.name, "Shop");
    assert.equal(validateMap({ ...map, project: { ...map.project, plain: "Uses GET /api/x" } }).ok, false);
  });

  it("counts what is left, down to nothing, and keeps text when an agent saves again", () => {
    let map = sampleMap();
    const before = plainTodo(map).left;
    assert.ok(before > 0);
    map = savePlain(map, {
      project: { plain: "A shop." },
      parts: [...map.containers, ...map.actors].map((x) => ({ id: x.id, plainName: "A part", plain: "It helps." })),
      domains: map.domains.map((d) => ({ id: d.id, plain: "Selling things." })),
      importance: map.processes.map((p) => ({ process: p.id, importance: 1 })),
      nodes: map.processes.flatMap((p) => p.nodes.map((n) => ({ process: p.id, node: n.id, detail: "It happens." }))),
      steps: map.traces.flatMap((t) => t.steps.map((_, i) => ({ trace: t.id, step: i + 1, plain: "It moves on." }))),
      entries: map.inventory.map((e) => ({ kind: e.kind, name: e.name, plain: "A page." })),
    }).map;
    assert.equal(plainTodo(map).left, 0);
    assert.equal(plainCoverage(map).percent, 100);
    const [t, p] = [map.traces[0]!, map.processes[0]!];
    const bare = { ...t, entry: t.entry!, steps: t.steps.map(({ plain: _p, ...s }) => s) };
    assert.equal(saveTrace(map, bare).map.traces[0]!.steps[0]!.plain, "It moves on.");
    const { importance: _i, ...rest } = p;
    const again = saveProcess(map, { ...rest, nodes: p.nodes.map(({ detail: _d, ...n }) => n) }).map.processes[0]!;
    assert.deepEqual([again.importance, again.nodes[0]!.detail], [1, "It happens."]);
    const other = saveTrace(map, { ...bare, steps: [{ ...bare.steps[0]!, label: "Something else" }, ...bare.steps.slice(1)] });
    assert.equal(other.map.traces[0]!.steps[0]!.plain, undefined, "a step that now does something else needs new words");
  });
});

describe("a journey as a list", () => {
  const p = {
    id: "p", name: "Pay", area: "x", actor: "a", trigger: { kind: "user-action", description: "x" }, outcome: "x",
    nodes: [
      { id: "s", type: "start", label: "Start", next: ["ok"] },
      { id: "ok", type: "decision", label: "Card works?", next: [{ when: "No", to: "bad" }, { when: "Later", to: "wait" }, { when: "Yes", to: "paid" }] },
      { id: "bad", type: "failure", label: "Payment refused" },
      { id: "wait", type: "wait", label: "Waits a day", next: ["ok"] },
      { id: "paid", type: "step", label: "Money taken", next: ["end"] },
      { id: "end", type: "end", label: "Done" },
    ],
  } as unknown as Process;
  it("follows the good way even when the refusal is listed first", () => {
    const steps = readSteps(p);
    assert.deepEqual(steps.map((s) => [s.n, s.node.id]), [[1, "s"], [2, "ok"], [3, "paid"], [4, "end"]]);
    assert.equal(steps[1]!.usually, "Yes");
    assert.deepEqual(steps[1]!.others.map((w) => [w.when, w.steps.map((n) => n.id), w.ends.how]), [["No", ["bad"], "stops"], ["Later", ["wait"], "back"]]);
    assert.deepEqual(failuresAt(p, "ok"), ["No: Payment refused"]);
  });
  it("tells every step of every example journey", async () => {
    for (const j of (await shop()).processes) {
      const seen = new Set<string>();
      const walk = (ws: ReturnType<typeof readSteps>[number]["others"]) => ws.forEach((w) => { w.steps.forEach((n) => seen.add(n.id)); if (w.ends.how === "asks") walk(w.ends.ways); });
      for (const s of readSteps(j)) { seen.add(s.node.id); walk(s.others); }
      assert.deepEqual(j.nodes.filter((n) => !seen.has(n.id)).map((n) => n.id), [], j.id);
    }
  });
});

describe("home and status", () => {
  it("puts every journey under one role", async () => {
    const map = await shop();
    assert.equal(homeRoles(map).reduce((n, r) => n + r.journeys.length, 0), map.processes.length);
  });
  it("has one answer", () => {
    const impact = (n: number) => ({ journeys: Array(n).fill({ reach: "lines" }), traces: Array(n).fill({ reach: "lines" }) });
    assert.equal(health({ tracked: true, impact: impact(0) }, { noSource: false }).text, "Up to date");
    assert.equal(health({ tracked: true, impact: impact(1) }, { noSource: false }).text, "1 journey may be out of date");
    assert.equal(health({ tracked: false, impact: impact(0) }, { noSource: false }).state, "unknown");
    assert.equal(health({ tracked: true, impact: impact(3) }, { noSource: true }).state, "unknown");
  });
});

it("the GitHub check runs the version it was released with", async () => {
  const { version } = JSON.parse(await readFile("package.json", "utf8")) as { version: string };
  assert.ok((await readFile("action.yml", "utf8")).includes(`default: "${version}"`));
});

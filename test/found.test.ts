/** Problems found while using rc.3 on a large project. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { savePlain, saveProcess, saveTrace } from "../src/ops.js";
import { checkRefs, planRepair } from "../src/refs.js";
import { homeRoles, keyJourneys } from "../src/shared/home.js";
import { plainTodo } from "../src/shared/plain.js";
import type { FlowMap, Process, Trace } from "../src/shared/schema.js";
import { sampleMap } from "./fixtures.js";

const people = (journeys: Array<[string, string, string, 1 | 2 | 3]>): FlowMap => {
  const m = sampleMap();
  m.actors.push({ id: "seller", name: "Seller", kind: "person", summary: "Sells." });
  m.processes = journeys.map(([id, actor, area, importance]) => ({ ...m.processes[0]!, id, name: id, actor, area, importance }));
  return m;
};

describe("home shows the most important journeys first", () => {
  it("whoever else has a journey in the same area", () => {
    const m = people([
      ["a-sell", "seller", "orders", 1],
      ["b-pay", "customer", "orders", 1],
      ["c-look", "customer", "catalogue", 2],
      ["d-share", "customer", "platform", 2],
      ["e-sign-up", "customer", "orders", 1],
    ]);
    const mine = homeRoles(m).find((r) => r.id === "customer")!.journeys.map((j) => j.id);
    assert.deepEqual(mine, ["b-pay", "e-sign-up", "c-look", "d-share"]);
    assert.deepEqual(keyJourneys(m, 3).map((j) => j.id), ["a-sell", "b-pay", "e-sign-up"]);
  });
  it("and gives each area a turn among equals", () => {
    const m = people([["a1", "customer", "orders", 1], ["a2", "customer", "orders", 1], ["b1", "customer", "catalogue", 1]]);
    assert.deepEqual(homeRoles(m)[0]!.journeys.map((j) => j.id), ["a1", "b1", "a2"]);
  });
});

describe("links that point at nothing", () => {
  const at = async (files: Record<string, string>, refs: string[]) => {
    const root = await mkdtemp(path.join(os.tmpdir(), "flow-empty-"));
    try {
      for (const [f, t] of Object.entries(files)) await writeFile(path.join(root, f), t);
      const m = sampleMap();
      m.inventory = [];
      m.modules = [];
      m.processes = [];
      m.containers = m.containers.map(({ paths: _p, ...c }) => c);
      m.traces = [{ ...m.traces[0]!, covers: [], steps: refs.map((r) => ({ ...m.traces[0]!.steps[0]!, action: "does it", code: [r] })) }];
      const r = await checkRefs(root, m);
      assert.deepEqual(r.stale, []);
      return r.empty.map((e) => [e.ref, e.problem]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  };
  it("reports a blank line, a comment and a closing bracket, and nothing else", async () => {
    const ts = ["// Pays.", "export function pay() {", "", "  charge(); // now", "}", "/* one */", "});", "  /**", "   * More.", "   */", "const a = [", "];", "const ptr = 1; }"].join("\n");
    const found = await at({ "a.ts": ts }, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13].map((n) => `a.ts:${n}`));
    assert.deepEqual(found.map(([r]) => Number(r!.split(":")[1])), [1, 3, 5, 6, 7, 8, 9, 10, 12]);
    assert.ok(found.every(([, p]) => /points at an empty line/.test(p!)));
    assert.match(found[0]![1]!, /comment/);
    assert.match(found[2]![1]!, /bracket/);
  });
  it("still repairs a link that was right until the code moved", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "flow-moved-"));
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], { cwd: root, stdio: "ignore" });
    try {
      const body = "export function pay() {\n  charge();\n}\n";
      await writeFile(path.join(root, "a.ts"), body);
      git("init", "-q");
      git("add", "-A");
      git("commit", "-qm", "one");
      const m = sampleMap();
      Object.assign(m, { inventory: [], modules: [], processes: [], containers: m.containers.map(({ paths: _p, ...c }) => c) });
      const step = { ...m.traces[0]!.steps[0]!, action: "pay() charges the card" };
      m.traces = [{ ...m.traces[0]!, covers: [], steps: [{ ...step, code: ["a.ts:1"] }, { ...step, code: ["a.ts:3"] }] }];
      m.generatedAt = new Date(Date.now() + 5000).toISOString();
      await writeFile(path.join(root, "a.ts"), `// new\n// lines\n${body}`);
      const r = await checkRefs(root, m);
      assert.deepEqual(r.stale.map((s) => [s.ref, s.suggestion]), [["a.ts:1", "a.ts:3"]]);
      const plan = await planRepair(root, m);
      assert.deepEqual(plan.moves.map((x) => [x.from, x.to]), [["a.ts:1", "a.ts:3"]]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
  it("knows comments of other languages, and accepts a range with code in it", async () => {
    const py = ["# Pay", "@login", "def pay():", "    '''Doc.'''", "", "    )"].join("\n");
    const found = await at({ "a.py": py, "q.sql": "-- pay\nselect 1;", "p.html": "<!-- x -->\n<p>x</p>", "c.css": "#main {\n}" }, ["a.py:1", "a.py:2", "a.py:3", "a.py:1-3", "a.py:5", "a.py:5-6", "q.sql:1", "q.sql:2", "p.html:1", "p.html:2", "c.css:1", "a.py"]);
    assert.deepEqual(found.map(([r]) => r), ["a.py:1", "a.py:5", "a.py:5-6", "q.sql:1", "p.html:1"]);
  });
});

describe("too many journeys marked most important", () => {
  const nine = () => people(Array.from({ length: 9 }, (_, i) => [`j${i}`, "customer", "orders", i < 8 ? 1 : 2] as [string, string, string, 1 | 2]));
  it("warns at the ninth for one user, not at the eighth", () => {
    const m = nine();
    assert.deepEqual(savePlain(m, { importance: [{ process: "j0", importance: 1 }] }).warnings, []);
    const r = savePlain(m, { importance: [{ process: "j8", importance: 1 }] });
    assert.match(r.warnings[0]!, /Customer has 9 journeys marked most important/);
    m.processes[8]!.actor = "seller";
    assert.deepEqual(savePlain(m, { importance: [{ process: "j8", importance: 1 }] }).warnings, [], "counted per user");
  });
  it("also when a journey is saved whole", () => {
    const m = nine();
    assert.ok(saveProcess(m, { ...m.processes[8]!, importance: 1 } as Process).warnings.some((w) => /9 journeys/.test(w)));
  });
  it("is decided once for the whole project, before the areas", () => {
    const m = nine();
    for (const p of m.processes.slice(0, 2)) delete p.importance;
    const first = plainTodo(m).work as { importance?: Array<{ process: string; who: string }> };
    assert.deepEqual(first.importance!.map((x) => [x.process, x.who]), [["j0", "Customer"], ["j1", "Customer"]]);
    assert.equal((plainTodo(m, "orders").work as { importance?: unknown }).importance, undefined);
  });
});

describe("step titles that belong to the step beside them", () => {
  const steps = (labels: string[]) => {
    const m = sampleMap();
    const names = ["OrderForm.submit", "check_rights", "OrderRepo.insert", "send_receipt"];
    const t = m.traces[0]!;
    return saveTrace(m, { ...t, entry: t.entry!, steps: names.map((n, i) => ({ ...t.steps[i]!, label: labels[i]!, action: `${n} does its part` })) } as Trace & { entry: NonNullable<Trace["entry"]> }).warnings.filter((w) => /title/.test(w));
  };
  it("warns when they moved by one, either way, and not when they are in order", () => {
    assert.deepEqual(steps(["OrderForm.submit", "check_rights", "OrderRepo.insert", "send_receipt"]), []);
    assert.equal(steps(["click", "OrderForm.submit", "check_rights", "OrderRepo.insert"]).length, 1);
    assert.equal(steps(["check_rights", "OrderRepo.insert", "send_receipt", "done"]).length, 1);
    assert.deepEqual(steps(["OrderForm.submit", "check_rights", "OrderRepo.insert", "OrderRepo.insert result"]), [], "one hand-over is fine");
    assert.deepEqual(steps(["click Pay", "check", "save", "mail"]), [], "titles without code names say nothing");
  });
});

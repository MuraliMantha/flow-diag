import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { changesFor, changesSinceMap, markChecked, settle, stampSave } from "../src/changes.js";
import { blockAt } from "../src/fingerprint.js";
import { doctor } from "../src/doctor.js";
import { movedLine, parseHunks } from "../src/git.js";
import { isSecretPath, previewCode } from "../src/preview.js";
import { planRepair } from "../src/refs.js";
import { planAgentText, planHook, writePlan } from "../src/setup.js";
import { mapChecklist, pathsThrough } from "../src/shared/checklist.js";
import { changeBrief, explain, EXPLAIN_MAX, explainText } from "../src/shared/explain.js";
import { impactMarkdown, impactText } from "../src/shared/impact.js";
import { validateMap, type FlowMap } from "../src/shared/schema.js";
import { bigMap } from "./big-map.js";

let tmp: string;
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

const ORDERS = `import db

class OrderService:
    def create_order(self, data):
        total = sum(data)
        return db.save(total)

    def cancel_order(self, order):
        order.cancelled = True
        return order


def send_receipt(order):
    return order
`;

/** Two journeys over one file, one over another, in the given folder prefix. */
function map(prefix = ""): FlowMap {
  const step = (from: string, to: string, action: string, code: string[]) => ({ from, to, kind: "call" as const, async: false, label: action, action, code, confidence: "verified" as const });
  const trace = (id: string, action: string, line: number, file = "orders.py") => ({ id, name: id, area: "sales", covers: [], steps: [step("buyer", "api", action, [`${prefix}${file}:${line}`]), step("api", "db", "saves", [`${prefix}${file}:${line}`])] });
  const process = (id: string, t: string) => ({
    id, name: `Buyer: ${id}`, area: "sales", actor: "buyer", trigger: { kind: "user-action" as const, description: "Clicks" }, outcome: "Done", rules: [`Rule of ${id}`],
    nodes: [
      { id: "start", type: "start" as const, label: "Buyer clicks", actor: "buyer", next: ["work"] },
      { id: "work", type: "step" as const, label: `The ${id} is handled`, actor: "system", next: ["ask"], implementedBy: [{ trace: t, steps: [1] }] },
      { id: "ask", type: "decision" as const, label: "Allowed?", actor: "system", next: [{ when: "Yes", to: "done" }, { when: "No", to: "no" }, { when: "Try again", to: "work" }] },
      { id: "done", type: "end" as const, label: "Done", actor: "buyer" },
      { id: "no", type: "failure" as const, label: "Refused", actor: "buyer" },
    ],
  });
  const r = validateMap({
    schemaVersion: 2,
    project: { name: "Shop" },
    actors: [{ id: "buyer", name: "Buyer", kind: "person", summary: "Buys" }],
    containers: [{ id: "api", name: "API", kind: "service", summary: "API" }, { id: "db", name: "DB", kind: "database", summary: "DB" }],
    domains: [{ id: "sales", name: "Sales", summary: "Sales", containers: ["api"] }],
    modules: [{ id: "orders", name: "Orders", summary: "Orders", domain: "sales", container: "api", paths: [`${prefix}lib`] }],
    traces: [trace("create", "OrderService.create_order saves", 4), trace("cancel", "OrderService.cancel_order", 8), trace("receipt", "send_receipt mails", 13)],
    processes: [process("create", "create"), process("cancel", "cancel"), process("receipt", "receipt")],
  });
  assert.ok(r.ok, r.ok ? "" : r.errors.join("\n"));
  return r.map;
}

let n = 0;
async function repo(files: Record<string, string> = { "orders.py": ORDERS }): Promise<string> {
  const root = path.join(tmp, `repo${n++}`);
  await mkdir(root, { recursive: true });
  git(root, "init", "-q", "-b", "main");
  await put(root, files);
  git(root, "add", "-A");
  git(root, "commit", "-qm", "one");
  return root;
}
async function put(root: string, files: Record<string, string>) {
  for (const [f, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, f)), { recursive: true });
    await writeFile(path.join(root, f), text);
  }
}
const ids = (m: { journeys: Array<{ id: string; reach: string }> }, reach = "lines") => m.journeys.filter((j) => j.reach === reach).map((j) => j.id).sort();

before(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "flow-diag-changes-"));
  process.env.FLOW_DIAG_HOME = path.join(tmp, "home");
});
after(() => rm(tmp, { recursive: true, force: true }));

describe("git reading", () => {
  it("follows a line through a diff", () => {
    const h = parseHunks("diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -2,0 +3,2 @@\n+--- a/fake\n+@@ -9 +9 @@\n@@ -5,2 +7 @@\n-a\n-b\n+c\n@@ -9 +9,0 @@\n-z\n").get("x")!;
    assert.equal(h.length, 3);
    assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((l) => movedLine(h, l)), [1, 2, 5, 6, null, null, 8, 9, null, 10]);
  });
  it("finds the function around a line, in Python and TypeScript", () => {
    const py = ORDERS.split("\n");
    assert.deepEqual(blockAt(py, 5), [4, 6]);
    assert.deepEqual(blockAt(py, 8), [8, 10]);
    assert.deepEqual(blockAt(py, 3), [3, 10]);
    const ts = ["class A {", "  @Post()", "  async create(x) {", "    if (x) {", "      go();", "    }", "  }", "", "  other() {", "  }", "}"];
    assert.deepEqual(blockAt(ts, 5), [2, 7]);
    assert.deepEqual(blockAt(ts, 2), [2, 7]);
  });
});

describe("impact", () => {
  it("names the journey whose function changed, and only that one as direct", async () => {
    const root = await repo();
    await put(root, { "orders.py": ORDERS.replace("order.cancelled = True", "order.cancelled = 1") });
    const { impact } = await changesFor(root, map());
    assert.deepEqual(ids(impact), ["cancel"]);
    assert.deepEqual(ids(impact, "file"), ["create", "receipt"]);
    assert.match(impactText(impact), /rule: Rule of cancel/);
  });
  it("is not fooled when code above moved everything down", async () => {
    const root = await repo();
    await put(root, { "orders.py": ORDERS.replace("import db", "import db\n\n# a\n# b\n# c\n# d\n# e") });
    const { impact } = await changesFor(root, map());
    assert.deepEqual(ids(impact), []);
    assert.equal(ids(impact, "file").length, 3);
  });
  it("reports files the map does not know, never as no impact", async () => {
    const root = await repo();
    await put(root, { "new.py": "x", "lib/a.py": "y" });
    const { impact } = await changesFor(root, map());
    assert.deepEqual(impact.unknown, ["new.py"]);
    assert.deepEqual(impact.known, ["lib/a.py"]);
    assert.match(impactText({ ...impact, known: [], journeys: [], traces: [] }), /Impact unknown/);
    const named = await changesFor(root, map(), { files: ["orders.py", "zzz.py"] });
    assert.deepEqual([ids(named.impact).length, named.impact.unknown], [3, ["zzz.py"]]);
    await assert.rejects(changesFor(root, map(), { files: ["../x"] }), /outside/);
    await assert.rejects(changesFor(root, map(), { base: "--output=x" }), /revision/);
  });
  it("works on one commit, the first commit, deleted and renamed files", async () => {
    const root = await repo();
    assert.equal(ids((await changesFor(root, map(), { commit: "HEAD" })).impact).length, 3);
    await put(root, { "orders.py": ORDERS.replace("return order\n\n\n", "return 1\n\n\n") });
    git(root, "commit", "-qam", "two");
    assert.deepEqual(ids((await changesFor(root, map(), { commit: "HEAD" })).impact), ["cancel"]);
    git(root, "mv", "orders.py", "moved.py");
    git(root, "commit", "-qm", "three");
    const mv = (await changesFor(root, map(), { commit: "HEAD" })).impact;
    assert.deepEqual([mv.known, mv.unknown], [["moved.py"], []]);
    git(root, "rm", "-q", "moved.py");
    assert.equal(ids((await changesFor(root, map(), { base: "HEAD~2" })).impact).length, 3);
  });
  it("handles a folder with several repositories, also from inside a git hook", async () => {
    const root = path.join(tmp, "multi");
    await mkdir(path.join(root, "be"), { recursive: true });
    git(path.join(root, "be"), "init", "-q", "-b", "main");
    await put(root, { "be/orders.py": ORDERS });
    git(path.join(root, "be"), "add", "-A");
    git(path.join(root, "be"), "commit", "-qm", "one");
    await put(root, { "be/orders.py": ORDERS.replace("sum(data)", "0") });
    process.env.GIT_DIR = path.join(tmp, "nowhere");
    try {
      const { impact } = await changesFor(root, map("be/"));
      assert.deepEqual([ids(impact), impact.known], [["create"], ["be/orders.py"]]);
    } finally {
      delete process.env.GIT_DIR;
    }
  });
  it("keeps markup, links and mentions out of the pull request comment", () => {
    const evil = "<img src=x> @everyone [a](http://x.y) | `c`\n# h";
    const md = impactMarkdown({ known: ["a"], unknown: [evil], tests: [], other: [], traces: [], journeys: [{ id: "x", name: evil, area: "a", reach: "lines", steps: [{ id: "s", label: evil, reach: "lines" }], rules: [evil] }] });
    assert.ok(!/<img|@everyone|\]\(http|\n# h/.test(md), md);
  });
});

describe("what changed since the map", () => {
  it("counts from the map's date, forgets re-checked code paths, and settles once committed", async () => {
    const root = await repo();
    let m: FlowMap = { ...map(), generatedAt: new Date(Date.now() + 2000).toISOString() };
    m = await stampSave(root, m, { ...m, project: { name: "Renamed" } });
    assert.equal(m.checked!.commits["."], git(root, "rev-parse", "HEAD"));
    assert.equal((await changesSinceMap(root, m)).impact.journeys.length, 0);

    await put(root, { "orders.py": ORDERS.replace("sum(data)", "0").replace("cancelled = True", "cancelled = 1") });
    assert.deepEqual(ids((await changesSinceMap(root, m)).impact), ["cancel", "create"]);
    m = await markChecked(root, m, ["create"]);
    assert.deepEqual((await settle(root, m)).left, ["cancel"]);
    m = await markChecked(root, m, ["cancel"]);
    const done = await settle(root, m);
    assert.deepEqual([done.left, done.settled], [[], true], "it does not matter that the code is not committed");
    assert.deepEqual(Object.keys(done.map.checked!.prints!).sort(), ["cancel", "create", "receipt"]);
    assert.ok(validateMap(done.map).ok);
    const reviewNow = async () => ids((await changesSinceMap(root, done.map)).impact);
    assert.deepEqual(await reviewNow(), []);
    git(root, "commit", "-qam", "two");
    assert.deepEqual(await reviewNow(), [], "committing changes nothing");

    // Only the function that changed, whatever else the file holds. Comments and blank lines do not count.
    const now = ORDERS.replace("sum(data)", "0").replace("cancelled = True", "cancelled = 1");
    await put(root, { "orders.py": now.replace("def cancel_order", "# why\n\n    def cancel_order").replace("        order.cancelled", "        # note\n        order.cancelled") });
    assert.deepEqual(await reviewNow(), []);
    await put(root, { "orders.py": `# top\n${now.replace("return db.save(total)", "return total")}` });
    assert.deepEqual(await reviewNow(), ["create"]);

    // A change after the check counts again.
    await put(root, { "orders.py": ORDERS });
    assert.ok(ids((await changesSinceMap(root, m)).impact).includes("create"));
  });
  it("says so when it cannot know", async () => {
    const root = path.join(tmp, "plain");
    await put(root, { "orders.py": ORDERS });
    const c = await changesSinceMap(root, map());
    assert.equal(c.tracked, false);
    // Fingerprints work without git, once every code path has one.
    const m = await markChecked(root, map(), ["create", "cancel", "receipt"]);
    assert.deepEqual(ids((await changesSinceMap(root, m)).impact), []);
    await put(root, { "orders.py": ORDERS.replace("cancelled = True", "cancelled = 1") });
    assert.deepEqual(ids((await changesSinceMap(root, m)).impact), ["cancel"]);
  });
});

describe("link repair", () => {
  const far = "# x\n".repeat(60);
  const dated = (m: FlowMap): FlowMap => ({ ...m, generatedAt: new Date(Date.now() + 2000).toISOString() });
  it("moves links with git, keeps the rest of the map, and is done after one run", async () => {
    const root = await repo();
    await put(root, { "orders.py": far + ORDERS });
    const m = dated(map());
    const plan = await planRepair(root, m);
    assert.equal(plan.moves.length, 6);
    assert.deepEqual(plan.review.map((r) => r.where), ["module orders"]);
    assert.equal(plan.map.traces[0]!.steps[0]!.code![0], "orders.py:64");
    assert.equal(plan.map.traces[2]!.steps[0]!.code![0], "orders.py:73");
    assert.equal(m.traces[0]!.steps[0]!.code![0], "orders.py:4", "the given map is not touched");
    assert.equal((await planRepair(root, plan.map)).moves.length, 0);
  });
  it("without proof, only suggests a new place", async () => {
    const root = path.join(tmp, "nogit");
    await put(root, { "orders.py": far + ORDERS });
    const plan = await planRepair(root, map());
    assert.deepEqual([plan.moves.length, plan.map.traces[0]!.steps[0]!.code![0]], [0, "orders.py:4"]);
    assert.ok(plan.review.some((r) => r.where.startsWith("trace receipt") && r.suggestion === "orders.py:73"));
  });
  it("with a fingerprint, finds the very same function again, without git", async () => {
    const root = path.join(tmp, "prints");
    await put(root, { "orders.py": ORDERS });
    const m = await markChecked(root, map(), ["create", "cancel", "receipt"]);
    // Another function with the same name, and the code further down.
    await put(root, { "orders.py": `def send_receipt(x):\n    pass\n\n\n${far}${ORDERS}` });
    const plan = await planRepair(root, m);
    assert.deepEqual(plan.map.traces.map((t) => t.steps[0]!.code![0]), ["orders.py:68", "orders.py:72", "orders.py:77"]);
    assert.equal((await planRepair(root, plan.map)).moves.length, 0, "a second run has nothing to do");
  });

  // The faults found on a real project with 1.0.0-rc.2.
  const LONG = `class Desk:\n    def first(self):\n        return 1\n\n${Array.from({ length: 50 }, (_, i) => `    def filler_${i}(self):\n        return ${i}\n`).join("\n")}\n    def stats(self):\n        return 2\n\n    def _tag(self):\n        return 3\n`;
  const at = (text: string) => LONG.split("\n").findIndex((l) => l.includes(text)) + 1;
  const cite = (action: string, code: string[]): FlowMap => {
    const m = map();
    m.traces = [{ ...m.traces[0]!, steps: [{ ...m.traces[0]!.steps[0]!, action, code }, { ...m.traces[0]!.steps[1]!, action: "saves", code: ["desk.py:1"] }] }];
    m.processes = [];
    return m;
  };
  it("accepts a method far below its class heading", async () => {
    const root = await repo({ "desk.py": LONG, "lib/a.py": "" });
    const plan = await planRepair(root, dated(cite("Desk aggregates the counters", [`desk.py:${at("return 2")}`])));
    assert.deepEqual([plan.moves, plan.review], [[], []]);
  });
  it("keeps two places in one step apart", async () => {
    const root = await repo({ "desk.py": LONG, "lib/a.py": "" });
    // "first()" is one plain word; "_tag" is defined once, elsewhere.
    const m = dated(cite("first() reads it; afterwards _tag updates it", ["desk.py:3", `desk.py:${at("def _tag")}`]));
    await put(root, { "desk.py": `# new\n${LONG}` });
    const plan = await planRepair(root, m);
    assert.equal(new Set(plan.map.traces[0]!.steps[0]!.code).size, 2);
    assert.ok(plan.moves.every((x) => x.from !== x.to));
  });
  it("never moves a link to a line the step already names, or to where it is", async () => {
    const root = await repo({ "desk.py": LONG, "lib/a.py": "" });
    const m = dated(cite("send_mail then _tag", ["desk.py:3", `desk.py:${at("def _tag")}`]));
    git(root, "commit", "-q", "--allow-empty", "-m", "x");
    await put(root, { "desk.py": LONG.replace("return 1", "return 11") });
    const plan = await planRepair(root, m);
    assert.deepEqual(plan.moves, []);
    assert.equal(plan.map, m);
  });
  it("follows a renamed file", async () => {
    const root = await repo({ "orders.py": ORDERS, "lib/a.py": "" });
    await rename(path.join(root, "orders.py"), path.join(root, "sales.py"));
    git(root, "add", "-A");
    const plan = await planRepair(root, dated(map()));
    assert.equal(plan.map.traces[0]!.steps[0]!.code![0], "sales.py:4");
  });
});

describe("code preview", () => {
  it("shows cited lines only, never secrets or files outside", async () => {
    const root = path.join(tmp, "preview");
    await put(root, { "orders.py": ORDERS, ".env": "SECRET=1", "bin.py": "a\0b" });
    await put(tmp, { "outside.py": "secret" });
    const m = map();
    const p = await previewCode(root, m, "orders.py:4");
    assert.deepEqual([p.start, p.from, p.to, p.lines[3]], [1, 4, 4, "    def create_order(self, data):"]);
    const cite = (ref: string) => {
      const x = structuredClone(m);
      x.traces[0]!.steps[0]!.code = [ref];
      return previewCode(root, x, ref);
    };
    await assert.rejects(previewCode(root, m, "orders.py:5"), /does not point/);
    for (const bad of ["../outside.py", "..\\outside.py", path.join(tmp, "outside.py"), "orders.py::$DATA:1", ".env", ".ENV", "x/../.env", ".env.", "bin.py", ".git/config", "nope.py", "lib"]) await assert.rejects(cite(bad), bad);
    try {
      await symlink(tmp, path.join(root, "link"), "junction");
      await symlink(root, path.join(root, "self"), "junction");
    } catch {
      return; // No permission to make links here.
    }
    await assert.rejects(cite("link/outside.py"), /inside the project/);
    await assert.rejects(cite("self/.env"), /secrets/);
  });
  it("knows files that hold secrets", () => {
    for (const f of [".env", ".env.local", "prod.env", "a/id_rsa", "x.pem", "config/credentials.json", "client_secrets.json", ".aws/config", "infra/prod.tfvars", ".npmrc", "service-account-1.json"]) assert.ok(isSecretPath(f), f);
    for (const f of ["env.ts", "src/environment.py", "apps/secrets/views.py", "src/password-reset.tsx", "keys.ts"]) assert.ok(!isSecretPath(f), f);
  });
});

describe("explain and test checklist", () => {
  it("answers for a topic, a file and an entry point", () => {
    const m = map();
    assert.deepEqual(explain(m, "orders.py").journeys.map((j) => j.id), ["create", "cancel", "receipt"]);
    assert.match(explainText(m, explain(m, "receipt")), /Rules that must stay true:\n- Rule of receipt[\s\S]*orders\.py:13[\s\S]*can fail: Refused/);
    assert.match(explainText(m, explain(m, "zebra")), /^Unknown/);
    const big = bigMap();
    const e = big.inventory[0]!;
    assert.ok(explain(big, e.name).traces.length >= 1);
    assert.ok(explain(big, e.name.replace("POST ", "")).traces.length >= 1);
  });
  it("keeps an answer short, and says when it was cut", () => {
    const big = bigMap();
    for (const q of ["order", "a", big.processes[0]!.name, big.domains[0]!.name]) assert.ok(explainText(big, explain(big, q)).length <= EXPLAIN_MAX, q);
    const m = map();
    m.processes.forEach((p, i) => (p.rules = Array.from({ length: 20 }, (_, n) => `Rule ${i}-${n} ${"x".repeat(200)}`)));
    const t = explainText(m, explain(m, "orders.py"));
    assert.ok(t.length <= EXPLAIN_MAX && t.length > EXPLAIN_MAX - 600, String(t.length));
    assert.match(t, /Shortened/);
  });
  it("writes what to know before changing a journey", () => {
    const m = map();
    const brief = changeBrief(m, m.processes.find((p) => p.id === "receipt")!);
    assert.match(brief, /^# Before you change: [\s\S]*Rule of receipt[\s\S]*- Refused[\s\S]*- orders\.py \(line 13/);
    assert.match(changeBrief(m, { ...m.processes[0]!, rules: [], traces: [], nodes: [] }), /None written down[\s\S]*No code is linked/);
  });
  it("lists every way through, failures and loops included, and stays bounded", () => {
    const { cases } = pathsThrough(map().processes[0]!);
    assert.deepEqual(cases.map((c) => [c.end, c.fails, !!c.repeats]), [["Done", false, false], ["Refused", true, false], ["The create is handled", false, true]]);
    const wide = map().processes[0]!;
    wide.nodes = [
      { id: "start", type: "start", label: "s", next: ["d0"] },
      ...Array.from({ length: 30 }, (_, i) => ({ id: `d${i}`, type: "decision" as const, label: `q${i}`, next: [{ when: "a", to: `d${i + 1}` }, { when: "b", to: `d${i + 1}` }] })),
      { id: "d30", type: "end", label: "e" },
    ];
    const r = pathsThrough(wide);
    assert.deepEqual([r.cases.length, r.more], [60, true]);
    assert.match(mapChecklist(map(), "cancel"), /- \[ \] Allowed\? \*\*No\*\* → fails safely: Refused[\s\S]*- \[ \] Rule of cancel/);
    assert.throws(() => mapChecklist(map(), "nope"), /Unknown journey/);
  });
});

describe("set-up", () => {
  it("adds its section once and keeps the rest of the file", async () => {
    const root = await repo({ "AGENTS.md": "# Mine\r\nkeep\r\n" });
    const plan = await planAgentText(root);
    assert.equal(path.basename(plan.file), "AGENTS.md");
    assert.ok(plan.after.startsWith("# Mine\r\nkeep\r\n\r\n<!-- flow-diag:start -->"));
    await writePlan(plan);
    const again = await planAgentText(root);
    assert.equal(again.after, again.before);
    await assert.rejects(planAgentText(root, "../x.md"), /Only/);
  });
  it("never replaces someone else's hook", async () => {
    const root = await repo();
    const plan = await planHook(root);
    await writePlan(plan, true);
    assert.equal((await planHook(root)).before, plan.after);
    await writeFile(plan.file, "#!/bin/sh\necho mine\n");
    await assert.rejects(planHook(root), /left alone/);
    assert.match(await readFile(plan.file, "utf8"), /mine/);
  });
  it("doctor says how to fix a missing map", async () => {
    const checks = await doctor(await repo(), 65000);
    const bad = checks.find((c) => c.state === "bad");
    assert.match(bad!.text + bad!.fix, /No map.*flow-diag:map/s);
    assert.ok(checks.filter((c) => c.state !== "ok").every((c) => c.fix));
  });
});

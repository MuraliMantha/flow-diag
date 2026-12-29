import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { changesFor } from "../src/changes.js";
import { importsIn } from "../src/links.js";
import { fileKinds, globToRegExp } from "../src/shared/filekind.js";
import { impactHeadline, impactMarkdown, impactText, type Impact, type JourneyHit } from "../src/shared/impact.js";
import { decisionLinks, missingRefusal } from "../src/shared/quality.js";
import { workBy, workText } from "../src/shared/work.js";
import { problemReport } from "../src/doctor.js";
import { finishSpot, pickSteps, readSpot, startSpot } from "../src/spot.js";
import { writeMap } from "../src/store.js";
import { setTurnNote, turnNote, turnState } from "../src/turn.js";
import { bigMap } from "./big-map.js";
import { validateMap, type FlowMap, type Process } from "../src/shared/schema.js";

let tmp: string;
before(async () => void (tmp = await mkdtemp(path.join(os.tmpdir(), "flow-daily-"))));
after(() => rm(tmp, { recursive: true, force: true }));

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });

async function project(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(path.join(tmp, "p-"));
  await put(root, files);
  git(root, "init", "-q");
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

function shop(extra: Record<string, unknown> = {}): FlowMap {
  const r = validateMap({
    schemaVersion: 2,
    project: { name: "Shop", ...extra },
    containers: [{ id: "api", name: "API", kind: "service", summary: "API" }],
    domains: [{ id: "pay", name: "Payment", summary: "Pay", containers: ["api"] }, { id: "login", name: "Sign-in", summary: "Login", containers: ["api"] }],
    modules: [
      { id: "pay-mod", name: "Pay", summary: "Pay", domain: "pay", container: "api", paths: ["src/pay"] },
      { id: "login-mod", name: "Login", summary: "Login", domain: "login", container: "api", paths: ["src/login"] },
    ],
  });
  assert.ok(r.ok, JSON.stringify(r));
  return r.map;
}

const none: Impact = { known: [], unknown: [], tests: [], other: [], journeys: [], traces: [] };
const hit = (n: number, reach: JourneyHit["reach"], rules: string[] = []): JourneyHit => ({ id: `j${n}`, name: `Journey ${n}`, area: "pay", reach, steps: [], rules });

describe("which changed files count", () => {
  it("tells code from tests and from files that change nothing", () => {
    const kind = fileKinds();
    for (const f of ["src/pay/charge.ts", "app/latest.py", "package.json", "Dockerfile", "src/contest.ts", "db/schema.sql", "src/attests/run.go"]) assert.equal(kind(f), "code", f);
    for (const f of ["src/pay/charge.test.ts", "tests/a.py", "app/test_pay.py", "pkg/pay_test.go", "e2e/x.ts"]) assert.equal(kind(f), "test", f);
    for (const f of ["README.md", "docs/a.ts", "ui/a.css", "package-lock.json", "yarn.lock", "logo.PNG", "api/x_pb2.py", "a.min.js"]) assert.equal(kind(f), "other", f);
  });
  it("follows the project's own patterns", () => {
    const kind = fileKinds(["scripts/", "*.sql", "apps/*/seed/**"]);
    assert.deepEqual(["scripts/a/b.ts", "db/x.sql", "apps/shop/seed/one.ts", "src/scripts/a.ts", "apps/a/b/seed/one.ts"].map(kind), ["other", "other", "other", "code", "code"]);
    assert.ok(globToRegExp("a+(b).ts").test("x/a+(b).ts"));
  });
  it("leaves tests and documents out of the count of unknown files", async () => {
    const root = await project({ "src/pay/a.ts": "a\n" });
    await put(root, { "src/pay/a.test.ts": "t", "README.md": "r", "new.ts": "n" });
    const { impact } = await changesFor(root, shop());
    assert.deepEqual([impact.unknown, impact.tests, impact.other], [["new.ts"], ["src/pay/a.test.ts"], ["README.md"]]);
    assert.match(impactText(impact), /1 test file changed/);
    const own = await changesFor(root, shop({ ignore: ["new.ts"] }));
    assert.deepEqual(own.impact.unknown, []);
    assert.match(impactHeadline(own.impact), /^Only tests, documents/);
  });
});

describe("the impact sentence", () => {
  it("names the journeys, a rule to check and the unknown files, and never says safe", () => {
    const i = { ...none, known: ["a.ts"], unknown: ["b.ts", "c.ts"], journeys: [hit(1, "lines", ["Only a manager can refund"]), hit(2, "lines")] };
    assert.equal(impactHeadline(i), "This change affects 2 journeys: Journey 1 and Journey 2. Check that: Only a manager can refund. 2 changed code files are not on the map yet.");
    assert.match(impactText(i), /ask your agent to "map these 2 files with flow-diag"/);
    for (const x of [i, none, { ...none, known: ["a"] }, { ...none, unknown: ["a"] }, { ...none, tests: ["a"] }]) assert.doesNotMatch(impactText(x) + impactMarkdown(x), /\bsafe\b|no impact/i);
    assert.match(impactHeadline({ ...none, unknown: ["a", "b"] }), /^Impact unknown: the map does not know any of the 2/);
  });
  it("shows at most 5 possible journeys and only counts the ones in the same module", () => {
    const i = { ...none, known: ["a.ts"], journeys: [...Array.from({ length: 7 }, (_, n) => hit(n, "file")), ...Array.from({ length: 30 }, (_, n) => hit(100 + n, "module"))] };
    const t = impactText(i);
    assert.equal(t.match(/^- Journey/gm)!.length, 5);
    assert.match(t, /and 32 more/);
    assert.match(impactText({ ...none, known: ["a"], journeys: [hit(1, "module")] }), /Possibly affected: 1 journey that runs in/);
  });
});

describe("a new link between business areas", () => {
  it("reads imports", () => {
    assert.deepEqual(importsIn(`import { a } from "../login/check.js";`, "a.ts"), ["../login/check.js"]);
    assert.deepEqual(importsIn(`const a = require('./b')`, "a.js"), ["./b"]);
    assert.deepEqual(importsIn(`// from "./b"`, "a.ts"), []);
    assert.ok(importsIn("from ..login import check", "a/b.py").includes("./../login/check"));
    assert.deepEqual(importsIn("import apps.login.models as m", "b.py"), ["apps/login/models"]);
  });
  it("says it only when a new line really imports the other area", async () => {
    const root = await project({ "src/pay/a.ts": "one\n", "src/pay/old.ts": `import "../login/check";\n`, "src/login/check.ts": "ok\n" });
    await put(root, { "src/pay/old.ts": `import "../login/check";\nmore\n` });
    assert.equal((await changesFor(root, shop())).impact.links, undefined);
    await put(root, { "src/pay/a.ts": `import x from "../login/nothing-here";\none\n` });
    assert.equal((await changesFor(root, shop())).impact.links, undefined);
    await put(root, { "src/pay/a.ts": `import x from "../login/check.js";\none\n` });
    const { impact } = await changesFor(root, shop());
    assert.deepEqual(impact.links, [{ from: "Payment", to: "Sign-in", file: "src/pay/a.ts" }]);
    assert.match(impactText(impact), /Payment now uses Sign-in\. If Sign-in stops working, Payment can stop too/);
    const known = shop();
    known.edges.push({ from: "pay-mod", to: "login-mod", kind: "call" });
    assert.equal((await changesFor(root, known)).impact.links, undefined);
  });
});

describe("questions a journey should answer", () => {
  const journey = (over: Partial<Process> = {}): Process => ({
    id: "j", name: "Buyer pays for an order", area: "pay", actor: "buyer", trigger: { kind: "user-action", description: "Clicks" }, outcome: "Done",
    nodes: [
      { id: "start", type: "start", label: "Starts", next: ["ask"] },
      { id: "ask", type: "decision", label: "Enough?", next: [{ when: "Yes", to: "end" }, { when: "No", to: "start" }] },
      { id: "end", type: "end", label: "Done" },
    ],
    ...over,
  });
  it("asks what happens when a payment, a sign-in or an outside service refuses", () => {
    const m = shop();
    assert.equal(missingRefusal(m, journey()), "payment");
    assert.equal(missingRefusal(m, journey({ name: "Member signs in" })), "sign-in");
    assert.equal(missingRefusal(m, journey({ name: "Reader opens a page" })), null);
    assert.equal(missingRefusal(m, journey({ nodes: [...journey().nodes, { id: "no", type: "failure", label: "Refused" }] })), null);
  });
  it("counts the decisions that are linked to code", () => {
    const linked = journey();
    linked.nodes[1]!.implementedBy = [{ trace: "t" }];
    const d = decisionLinks({ processes: [linked, journey()] });
    assert.deepEqual([d.total, d.linked, d.percent, d.missing.length], [2, 1, 50, 1]);
    assert.equal(decisionLinks({ processes: [] }).percent, 100);
  });
});

describe("the note after each turn", () => {
  const paid = () => {
    const m = shop();
    m.actors = [{ id: "buyer", name: "Buyer", kind: "person", summary: "Buys" }];
    m.traces = [{ id: "t", name: "Pay", area: "pay", covers: [], steps: [1, 2].map((n) => ({ from: "buyer", to: "pay-mod", kind: "http" as const, async: false, label: `s${n}`, action: "a", code: [`src/pay/a.ts:${n}`], confidence: "verified" as const })) }];
    m.processes = [{ id: "p", name: "Buyer pays", area: "pay", actor: "buyer", trigger: { kind: "user-action", description: "Pays" }, outcome: "Paid", nodes: [{ id: "s", type: "start", label: "Start", next: ["e"], implementedBy: [{ trace: "t" }] }, { id: "e", type: "end", label: "Paid" }] }];
    return m;
  };
  it("is off until asked for, says a thing once, and is silent when nothing is affected", async () => {
    const root = await project({ "src/pay/a.ts": "one\ntwo\nthree\n", "src/x.ts": "x\n" });
    assert.ok((await writeMap(root, paid())).ok);
    git(root, "add", "-A");
    git(root, "commit", "-qm", "map");
    await put(root, { "src/pay/a.ts": "one!\ntwo\nthree\n" });
    assert.equal(await turnNote(root), null, "off");
    await setTurnNote(root, true);
    assert.match((await turnNote(root, 20_000))!, /affects 1 journey: Buyer pays/);
    assert.equal(await turnNote(root, 20_000), null, "not twice");
    git(root, "checkout", "-q", "--", "src/pay/a.ts");
    await put(root, { "src/x.ts": "y\n" });
    assert.equal(await turnNote(root, 20_000), null, "nothing affected");
    await put(root, { "src/pay/a.ts": "one!\ntwo\nthree\n" });
    assert.equal(await turnNote(root, 0), null, "too slow is silent");
    assert.equal((await turnState(root))!.slow, true);
    assert.match((await turnNote(root, 20_000))!, /Buyer pays/);
    await setTurnNote(root, false);
    assert.equal(await turnState(root), null);
  });
});

describe("the spot check", () => {
  it("picks steps with code from different code paths, and needs an answer for each", async () => {
    const root = await mkdtemp(path.join(tmp, "spot-"));
    const m = bigMap();
    const picks = await startSpot(root, m);
    assert.equal(picks.length, 10);
    assert.equal(new Set(picks.map((p) => p.trace)).size, 10);
    assert.ok(picks.every((p) => p.code.length && m.traces.find((t) => t.id === p.trace)!.steps[p.step - 1]!.label === p.label));
    await assert.rejects(finishSpot(root, []), /No answer for/);
    const results = picks.map((p, i) => ({ trace: p.trace, step: p.step, correct: i > 0 }));
    await assert.rejects(finishSpot(root, [...results, { trace: "zz", step: 1, correct: true }]), /Not part/);
    const r = await finishSpot(root, results);
    assert.deepEqual([r.right, r.of, r.wrong.length], [9, 10, 1]);
    assert.equal((await readSpot(root)).last!.right, 9);
    await assert.rejects(finishSpot(root, results), /No spot check was started/);
    assert.ok(pickSteps(m, 5, m.traces[0]!.area).every((p) => m.traces.find((t) => t.id === p.trace)!.area === m.traces[0]!.area));
    assert.equal(pickSteps({ ...m, traces: m.traces.slice(0, 1) }).length, Math.min(10, m.traces[0]!.steps.filter((s) => s.confidence === "verified").length));
  });
});

describe("the size of the work, and the problem report", () => {
  it("counts per area", () => {
    const w = workBy(shop(), ["pay", "pay", "login"]);
    assert.equal(workText(w, "code path", "code paths"), "3 code paths in 2 areas: Payment [pay] 2, Sign-in [login] 1");
  });
  it("holds no name from the project", async () => {
    const root = await mkdtemp(path.join(tmp, "secretname-"));
    const m = shop({ description: "Topsecret" });
    assert.ok((await writeMap(root, m)).ok);
    const r = await problemReport(root);
    assert.match(r, /containers: 1[\s\S]*plain words: \d+%/);
    for (const s of ["Shop", "Payment", "pay", "Topsecret", "secretname", "src/", root]) assert.ok(!r.includes(s), s);
    assert.match(await problemReport(path.join(tmp, "nothing")), /map: missing/);
  });
});

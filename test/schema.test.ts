import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { closest, codeInLabel, validateMap, type FlowMap } from "../src/shared/schema.js";
import { sampleMap } from "./fixtures.js";

function errorsOf(map: unknown): string[] {
  const result = validateMap(map);
  return result.ok ? [] : result.errors;
}

/** Assert that `mutate` makes the sample invalid with a message matching `pattern`. */
function rejects(mutate: (m: FlowMap) => void, pattern: RegExp) {
  const map = sampleMap();
  mutate(map);
  const errors = errorsOf(map);
  assert.ok(errors.some((e) => pattern.test(e)), `expected ${pattern}, got:\n${errors.join("\n") || "(valid)"}`);
}

describe("map format v2: shape", () => {
  it("accepts the sample map, which uses every part of the format", () => {
    assert.deepEqual(errorsOf(sampleMap()), []);
  });

  it("accepts the bundled example map (examples/shop)", () => {
    assert.deepEqual(errorsOf(JSON.parse(readFileSync("examples/shop/.flow-diag/map.json", "utf8"))), []);
  });

  it("defaults every collection to empty", () => {
    const result = validateMap({ schemaVersion: 2, project: { name: "Empty" } });
    assert.ok(result.ok);
    assert.deepEqual(result.map.traces, []);
    assert.deepEqual(result.map.processes, []);
  });

  it("rejects bad ids and unknown kinds with field paths", () => {
    rejects((m) => (m.containers[0]!.id = "Bad Id"), /^containers\[0\]\.id:/);
    rejects((m) => ((m.containers[0] as { kind: string }).kind = "server"), /^containers\[0\]\.kind:/);
    rejects((m) => ((m.traces[0]!.steps[0] as { kind: string }).kind = "rpc"), /^traces\[0\]\.steps\[0\]\.kind:/);
  });

  it("enforces the size limits", () => {
    rejects((m) => (m.domains = Array.from({ length: 41 }, (_, i) => ({ ...m.domains[0]!, id: `d${i}` }))), /^domains:/);
    rejects((m) => (m.traces[0]!.steps = m.traces[0]!.steps.slice(0, 1)), /^traces\[0\]\.steps:/);
  });
});

describe("map format v2: architecture references", () => {
  it("keeps ids unique across actors, containers, domains and modules", () => {
    rejects((m) => (m.modules[0]!.id = "api"), /modules\[0\]\.id: 'api' is already used by containers\[1\]/);
  });

  it("requires a module's domain to exist and suggests one", () => {
    rejects((m) => (m.modules[0]!.domain = "order"), /module 'order-service' has unknown domain 'order'; nearest: 'orders'/);
  });

  it("suggests the domain whose modules share the code path", () => {
    rejects((m) => {
      m.modules[1]!.domain = "billing";
      m.modules[1]!.paths = ["server/orders/payments.ts"];
    }, /unknown domain 'billing'; nearest: 'orders'/);
  });

  it("requires a module's container and a domain's containers to exist", () => {
    rejects((m) => (m.modules[0]!.container = "apii"), /modules\[0\]\.container: no container with id 'apii'; did you mean 'api'/);
    rejects((m) => (m.domains[0]!.containers = ["nope"]), /domains\[0\]\.containers\[0\]: no container/);
  });

  it("requires edge ends to exist", () => {
    rejects((m) => m.edges.push({ from: "api", to: "telemetry", kind: "http" }), /edges\[0\]\.to: no actor, container, domain or module with id 'telemetry'/);
  });
});

describe("map format v2: inventory and traces", () => {
  it("rejects duplicate inventory entries (kind + name, any case)", () => {
    rejects((m) => m.inventory.push({ kind: "endpoint", name: "post /api/orders" }), /duplicate entry endpoint/);
  });

  it("requires trace entry and covers to be in the inventory", () => {
    rejects((m) => (m.traces[0]!.entry = { kind: "endpoint", name: "POST /api/nope" }), /traces\[0\]\.entry: .*not in the inventory/);
    rejects((m) => m.traces[0]!.covers.push({ kind: "task", name: "nope" }), /traces\[0\]\.covers\[1\]: .*not in the inventory/);
  });

  it("requires step ends to be actors, containers or modules, with a suggestion", () => {
    rejects((m) => (m.traces[0]!.steps[1]!.to = "order-servce"), /steps\[1\]\.to: no actor, container or module with id 'order-servce'; did you mean 'order-service'/);
    rejects((m) => (m.traces[0]!.steps[1]!.to = "orders"), /steps\[1\]\.to: no actor, container or module with id 'orders'/);
  });

  it("forbids code on a 'likely' step and requires it on a 'verified' one", () => {
    rejects((m) => (m.traces[1]!.steps[4]!.code = ["server/x.ts:1"]), /confidence 'likely' must have no code/);
    rejects((m) => delete m.traces[0]!.steps[0]!.code, /confidence 'verified' needs at least one code reference/);
  });

  it("rejects duplicate trace ids", () => {
    rejects((m) => m.traces.push({ ...m.traces[0]! }), /duplicate trace id 'checkout'/);
  });
});

describe("map format v2: processes", () => {
  const nodes = (m: FlowMap) => m.processes[0]!.nodes;

  it("needs exactly one start and at least one end", () => {
    rejects((m) => (nodes(m)[1]!.type = "start"), /needs exactly one 'start' node, found 2/);
    rejects((m) => (nodes(m)[5]!.type = "failure"), /needs at least one 'end' node/);
  });

  it("forbids next on end and failure nodes", () => {
    rejects((m) => (nodes(m)[5]!.next = ["start"]), /a 'end' node ends the process; remove 'next'/);
  });

  it("needs next on start, step and wait nodes", () => {
    rejects((m) => delete nodes(m)[1]!.next, /nodes\[1\]\.next: a 'step' node needs 'next'/);
  });

  it("needs two or more labelled branches on a decision", () => {
    rejects((m) => (nodes(m)[2]!.next = [{ when: "Yes", to: "paid" }]), /a decision needs 2 or more labelled branches/);
    rejects((m) => (nodes(m)[2]!.next = ["paid", "unpaid"]), /a decision needs 2 or more labelled branches/);
    rejects((m) => (nodes(m)[1]!.next = [{ when: "x", to: "ok" }]), /only decisions have labelled branches/);
  });

  it("rejects dangling next and unreachable nodes", () => {
    rejects((m) => (nodes(m)[0]!.next = ["pai"]), /nodes\[0\]\.next: no node with id 'pai'; did you mean .*'pay'/);
    rejects((m) => nodes(m).push({ id: "orphan", type: "end", label: "Never reached" }), /'orphan' cannot be reached from the start/);
  });

  it("rejects code names in process labels, with a hint", () => {
    rejects((m) => (nodes(m)[3]!.label = "OrderRepo.markPaid runs"), /contains a (Class\.method reference|method call)/);
    rejects((m) => (nodes(m)[3]!.label = "Calls mark_paid"), /contains a snake_case identifier \('mark_paid'\)/);
    rejects((m) => (nodes(m)[3]!.label = "Runs markPaid()"), /contains a function call/);
    rejects((m) => (nodes(m)[3]!.label = "See server/orders/repo.ts"), /contains a file path/);
  });

  it("accepts plain words, including brand names", () => {
    for (const label of ["Customer pays with PayPal", "Learner watches a YouTube lesson", "Payment succeeds?", "Sends the e-mail (2 attempts)"]) {
      assert.equal(codeInLabel(label), null, label);
    }
  });

  it("checks implementedBy traces and step numbers", () => {
    rejects((m) => (nodes(m)[1]!.implementedBy = [{ trace: "checkut", steps: [1] }]), /implementedBy\[0\]\.trace: no trace with id 'checkut'; did you mean 'checkout'/);
    rejects((m) => (nodes(m)[1]!.implementedBy = [{ trace: "checkout", steps: [5] }]), /trace 'checkout' has 4 steps, so step 5 does not exist/);
  });

  it("checks the process actor, lanes and trace links", () => {
    rejects((m) => (m.processes[0]!.actor = "buyer"), /processes\[0\]\.actor: no actor with id 'buyer'/);
    rejects((m) => (nodes(m)[1]!.actor = "admin"), /nodes\[1\]\.actor: no actor \(or 'system'\)/);
    rejects((m) => (m.processes[0]!.traces = ["ghost"]), /processes\[0\]\.traces\[0\]: no trace with id 'ghost'/);
  });
});

describe("closest", () => {
  it("prefers containment, then edit distance, and gives up on unrelated ids", () => {
    assert.deepEqual(closest("order", ["orders", "catalogue"]), ["orders"]);
    assert.deepEqual(closest("zzz", ["orders", "catalogue"]), []);
  });
});

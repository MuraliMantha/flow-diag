/** Serves the synthetic large map from a temporary folder, with its own data folder: nothing of yours is touched. */
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { bigMap } from "../test/big-map.js";

const dir = mkdtempSync(path.join(tmpdir(), "flow-diag-e2e-"));
const root = path.join(dir, "big-project");
mkdirSync(path.join(root, ".flow-diag"), { recursive: true });
writeFileSync(path.join(root, ".flow-diag", "map.json"), JSON.stringify(bigMap(), null, 2));
// One small project per browser set-up, in git, whose code moved and changed after it was mapped.
const code = `class OrderService:
    def create_order(self, data):
        return sum(data)

    def cancel_order(self, order):
        order.cancelled = True
        return order
`;
const step = (action: string, line: number) => ({ from: "buyer", to: "api", kind: "http", async: false, label: action, action, code: [`orders.py:${line}`], confidence: "verified" });
const trace = (id: string, action: string, line: number) => ({ id, name: `Code of ${id}`, area: "sales", covers: [], steps: [step(action, line), step(action, line)] });
const journey = (id: string) => ({
  id, name: `Buyer: ${id}`, area: "sales", actor: "buyer", trigger: { kind: "user-action", description: "Buyer clicks" }, outcome: "It is done",
  nodes: [
    { id: "start", type: "start", label: "Buyer clicks", actor: "buyer", next: ["work"] },
    { id: "work", type: "step", label: "The order is handled", actor: "system", next: ["end"], implementedBy: [{ trace: id, steps: [1, 2] }] },
    { id: "end", type: "end", label: "Done", actor: "buyer" },
  ],
});
const small = ["laptop-light", "desktop-dark"].map((name) => {
  const at = path.join(dir, `small-${name}`);
  mkdirSync(path.join(at, ".flow-diag"), { recursive: true });
  writeFileSync(path.join(at, "orders.py"), code);
  const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...a], { cwd: at, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "one");
  const map = {
    schemaVersion: 2, project: { name: `Small ${name}` },
    actors: [{ id: "buyer", name: "Buyer", kind: "person", summary: "Buys." }],
    containers: [{ id: "api", name: "API", kind: "service", summary: "The API." }],
    domains: [{ id: "sales", name: "Sales", summary: "Orders.", containers: ["api"] }],
    modules: [], edges: [], inventory: [],
    traces: [trace("create", "OrderService.create_order adds up", 2), trace("cancel", "OrderService.cancel_order", 5)],
    processes: [journey("create"), journey("cancel")],
    checked: { at: new Date().toISOString(), commits: { ".": git("rev-parse", "HEAD") } },
  };
  writeFileSync(path.join(at, ".flow-diag", "map.json"), JSON.stringify(map, null, 2));
  writeFileSync(path.join(at, "orders.py"), "# note\n".repeat(60) + code.replace("cancelled = True", "cancelled = 1"));
  return { id: "", root: at, name: `Small ${name}`, addedAt: new Date().toISOString() };
});
mkdirSync(path.join(dir, "home"), { recursive: true });
writeFileSync(path.join(dir, "home", "projects.json"), JSON.stringify([{ id: "", root, name: "Big Example", addedAt: new Date().toISOString() }, ...small]));

const server = spawn(process.execPath, ["dist/cli.js", "serve", "--port", "4597", "--project", root, "--no-open", "--quiet"], {
  stdio: "inherit",
  env: { ...process.env, FLOW_DIAG_HOME: path.join(dir, "home") },
});
const stop = () => {
  server.kill();
  rmSync(dir, { recursive: true, force: true });
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
server.on("exit", (code) => process.exit(code ?? 0));

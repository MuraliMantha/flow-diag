import { promises as fs } from "node:fs";
import { changesSinceMap } from "./changes.js";
import { health } from "./shared/health.js";
import { impactHeadline } from "./shared/impact.js";
import { checkRefs } from "./refs.js";
import { homeDir, readMap } from "./store.js";
import { coverage } from "./status.js";
import { VERSION } from "./version.js";
import { probe } from "./viewer.js";

export interface Check {
  state: "ok" | "warn" | "bad";
  text: string;
  fix?: string;
}

/** Looks at the set-up and the map, and says how to fix each problem. Changes nothing and stays offline. */
export async function doctor(root: string, port: number): Promise<Check[]> {
  const out: Check[] = [];
  const node = Number(process.versions.node.split(".")[0]);
  out.push(node >= 20 ? { state: "ok", text: `Node ${process.versions.node}` } : { state: "bad", text: `Node ${process.versions.node} is too old`, fix: "install Node 20 or newer from https://nodejs.org" });

  const viewer = await probe(port);
  if (viewer.state === "free") out.push({ state: "ok", text: `Port ${port} is free for the viewer` });
  else if (viewer.state === "taken") out.push({ state: "warn", text: `Port ${port} is used by another program`, fix: "nothing to do: the viewer picks the next free port. To choose one yourself, set FLOW_DIAG_PORT" });
  else if (viewer.version === VERSION) out.push({ state: "ok", text: `The viewer is running on port ${port}` });
  else out.push({ state: "warn", text: `The viewer on port ${port} is version ${viewer.version}; this is ${VERSION}`, fix: "stop the old one (Ctrl+C in its window, or end its node process), then run 'flow-diag'" });

  await fs
    .mkdir(homeDir(), { recursive: true })
    .then(() => fs.access(homeDir(), fs.constants.W_OK))
    .then(() => out.push({ state: "ok", text: `Settings folder: ${homeDir()}` }))
    .catch(() => out.push({ state: "bad", text: `Cannot write to ${homeDir()}`, fix: "allow writing there, or set FLOW_DIAG_HOME to another folder" }));

  const got = await readMap(root).catch((err: Error) => ({ status: "invalid" as const, file: root, errors: [err.message] }));
  if (got.status === "missing") {
    out.push({ state: "bad", text: `No map in ${root}`, fix: "run /flow-diag:map in Claude Code, or ask your agent to map the project" });
    return out;
  }
  if (got.status === "invalid") {
    out.push({ state: "bad", text: `The map has ${got.errors.length} problem${got.errors.length === 1 ? "" : "s"}`, fix: "run 'flow-diag validate' for the list" });
    return out;
  }
  const { map } = got;
  out.push(
    got.migrated
      ? { state: "warn", text: "The map is in the old format", fix: "run 'flow-diag migrate'" }
      : { state: "ok", text: `The map is valid: ${map.processes.length} journeys, ${map.traces.length} code paths` },
  );
  const cov = coverage(map);
  if (cov.total) out.push(cov.covered === cov.total ? { state: "ok", text: `All ${cov.total} entry points are explained` } : { state: "warn", text: `${cov.total - cov.covered} of ${cov.total} entry points are not explained`, fix: "run /flow-diag:map; it continues where it stopped" });
  const [refs, changes] = await Promise.all([checkRefs(root, map), changesSinceMap(root, map)]);
  if (refs.noSource) out.push({ state: "warn", text: "None of the files the map points at are here", fix: "run this in the project's own folder" });
  else if (refs.stale.length) out.push({ state: "warn", text: `${refs.stale.length} of ${refs.checked} links to the code are out of date`, fix: "run 'flow-diag refresh'" });
  else out.push({ state: "ok", text: `All ${refs.checked} links to the code work` });
  const h = health(changes, refs);
  if (refs.noSource) return out;
  if (!changes.tracked) out.push({ state: "warn", text: `${h.text}: ${changes.why!}`, fix: "keep the project in git to see what changed since the map was made" });
  else {
    out.push(h.state === "review" ? { state: "warn", text: `${h.text}. ${impactHeadline(changes.impact)}`, fix: "run /flow-diag:refresh in Claude Code" } : { state: "ok", text: h.text });
  }
  return out;
}

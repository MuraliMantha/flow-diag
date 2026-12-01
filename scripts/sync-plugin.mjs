// Copies the built CLI and UI into the Claude Code plugin, which is installed
// straight from this repository and must run without `npm install`.
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const runtime = new URL("plugin/flow-diag/runtime/", root);

await rm(runtime, { recursive: true, force: true });
await mkdir(runtime, { recursive: true });
await cp(new URL("dist/cli.js", root), new URL("cli.js", runtime));
await cp(new URL("dist/ui/", root), new URL("ui/", runtime), { recursive: true });
// The bundle is ESM; make that explicit for Node regardless of parent folders.
await writeFile(new URL("package.json", runtime), `${JSON.stringify({ type: "module" }, null, 2)}\n`);

// Keep the plugin manifest's version in step with package.json.
const pkg = JSON.parse(await readFile(new URL("package.json", root), "utf8"));
const manifestUrl = new URL("plugin/flow-diag/.claude-plugin/plugin.json", root);
const manifest = JSON.parse(await readFile(manifestUrl, "utf8"));
if (manifest.version !== pkg.version) {
  manifest.version = pkg.version;
  await writeFile(manifestUrl, `${JSON.stringify(manifest, null, 2)}\n`);
}
console.log(`Plugin runtime updated to ${pkg.version}.`);

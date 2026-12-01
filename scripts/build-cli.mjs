// Bundles the CLI (viewer server + MCP server) into one dependency-free file,
// so the Claude Code plugin and `npx` both run it without an install step.
import { build } from "esbuild";
import { readFile } from "node:fs/promises";

const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));

await build({
  entryPoints: ["src/cli.ts"],
  outfile: "dist/cli.js",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  minifySyntax: true,
  minifyWhitespace: true,
  // Keep identifiers so stack traces in bug reports stay readable.
  minifyIdentifiers: false,
  sourcemap: false,
  legalComments: "eof",
  // Some bundled CommonJS dependencies call require(); give ESM output one.
  banner: {
    js: "#!/usr/bin/env node\nimport { createRequire as __flowDiagCreateRequire } from 'node:module';\nconst require = __flowDiagCreateRequire(import.meta.url);",
  },
  define: { __FLOW_DIAG_VERSION__: JSON.stringify(pkg.version) },
  logLevel: "info",
});

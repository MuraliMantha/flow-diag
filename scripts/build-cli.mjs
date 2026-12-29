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

// The page behind "flow-diag publish": one script and one stylesheet, put inside the page itself.
await build({
  entryPoints: { share: "ui/src/share.tsx" },
  outdir: "dist/ui",
  bundle: true,
  platform: "browser",
  format: "iife",
  target: "es2022",
  jsx: "automatic",
  minify: true,
  sourcemap: false,
  legalComments: "none",
  define: { "process.env.NODE_ENV": '"production"' },
  logLevel: "info",
});

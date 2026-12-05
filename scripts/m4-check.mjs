// Dev helper: checks global search, the inventory tab, the stale badge, export
// and compare on a running viewer in the installed Chrome (Phase G/H acceptance),
// and saves screenshots.
// Usage: PROJECT=<id> node scripts/m4-check.mjs <origin> <out-dir> <search-query> <expected-trace-id> [project-root-to-rename-in] [file-to-rename]
// DARK=1 for the dark colour scheme.
import { existsSync, mkdirSync, readFileSync, renameSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const [origin, outDir, query, expectTrace, root, renameFile] = process.argv.slice(2);
if (!origin || !outDir || !query || !expectTrace) {
  console.error("usage: PROJECT=<id> node scripts/m4-check.mjs <origin> <out-dir> <search-query> <expected-trace-id> [root] [file-to-rename]");
  process.exit(2);
}
mkdirSync(outDir, { recursive: true });
const project = process.env.PROJECT;
const browser = await chromium.launch({ channel: "chrome" });
const context = await browser.newContext({ viewport: { width: 1600, height: 900 }, colorScheme: process.env.DARK ? "dark" : "light", acceptDownloads: true });
await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
const report = {};
const shot = (name) => page.screenshot({ path: path.join(outDir, `${name}.png`) });
const q = (sel) => page.evaluate((s) => document.querySelector(s)?.textContent?.trim() ?? null, sel);

// --- G: global search lands on the trace; P and A work from there -------------
await page.goto(`${origin}/?project=${project}`, { waitUntil: "domcontentloaded" });
await page.waitForSelector('.arch-canvas[data-ready="1"] .arch-node', { timeout: 20000 });
await page.keyboard.press("/");
await page.keyboard.type(query);
await page.waitForSelector(".gsearch-hit");
report.search = await page.evaluate(() => ({
  groups: [...document.querySelectorAll(".gsearch-group")].map((g) => g.textContent),
  first: document.querySelector(".gsearch-hit .gsearch-title")?.textContent,
}));
await shot("search");
await page.keyboard.press("Enter");
await page.waitForSelector(".seq-step", { timeout: 15000 });
report.searchLanded = { url: await page.evaluate(() => location.search), title: await q(".stage-title h1") };
report.searchOk = report.searchLanded.url.includes(`trace=${expectTrace}`);
await page.keyboard.press("ArrowRight");
await page.keyboard.press("p");
await page.waitForSelector(".proc-node", { timeout: 15000 });
report.pOpens = { url: await page.evaluate(() => location.search), selected: await q(".proc-node.is-selected") };
await page.goBack().catch(() => {});
await page.goto(`${origin}/?project=${project}&view=traces&trace=${expectTrace}&step=1`, { waitUntil: "domcontentloaded" });
await page.waitForSelector(".seq-step");
await page.keyboard.press("a");
await page.waitForSelector('.arch-canvas[data-ready="1"] .arch-node', { timeout: 20000 });
await page.waitForTimeout(300);
report.aHighlights = { stepLabels: await page.locator(".arch-edge-label.is-step").count(), banner: await q(".arch-trace-banner") };

// --- G: inventory -------------------------------------------------------------
await page.locator(".view-tab", { hasText: "Inventory" }).click();
await page.waitForSelector(".inv-table");
report.inventory = await page.evaluate(() => ({
  rows: document.querySelectorAll(".inv-row").length,
  areas: [...document.querySelectorAll(".inv-area")].map((a) => a.textContent),
  statuses: [...document.querySelectorAll(".inv-status")].map((s) => s.textContent),
}));
await page.locator(".th-sort", { hasText: "Name" }).click();
report.inventorySortedByName = await page.evaluate(() => [...document.querySelectorAll(".inv-name > code")].map((c) => c.textContent).slice(0, 3));
await shot("inventory");
await page.locator(".inv-row").first().click();
await page.waitForTimeout(400);
report.rowOpens = await page.evaluate(() => location.search);

// --- H: stale badge, before and after renaming a file -------------------------
await page.goto(`${origin}/?project=${project}`, { waitUntil: "domcontentloaded" });
await page.waitForSelector('.arch-canvas[data-ready="1"] .arch-node', { timeout: 20000 });
await page.waitForTimeout(800);
report.staleBefore = await q(".stale-badge");
if (root && renameFile) {
  const from = path.join(root, renameFile);
  const to = `${from}.renamed`;
  const map = JSON.parse(readFileSync(path.join(root, ".flow-diag", "map.json"), "utf8"));
  const expected = JSON.stringify(map).split(`"${renameFile}`).length - 1;
  renameSync(from, to);
  try {
    // The server re-checks code references at most every 30 s while the map itself is unchanged.
    await new Promise((r) => setTimeout(r, 31_000));
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector(".stale-badge", { timeout: 20000 });
    report.staleAfter = await q(".stale-badge");
    report.staleExpected = expected;
    await page.locator(".stale-badge").click();
    await page.waitForSelector(".inv-stale-list li");
    report.staleList = await page.evaluate(() => [...document.querySelectorAll(".inv-stale-list li")].map((l) => l.textContent));
    report.staleRows = await page.locator(".inv-status.is-stale").count();
    await shot("stale");
  } finally {
    if (existsSync(to)) renameSync(to, from);
  }
}

// --- H: export ------------------------------------------------------------------
await page.goto(`${origin}/?project=${project}&view=traces&trace=${expectTrace}`, { waitUntil: "domcontentloaded" });
await page.waitForSelector(".seq-step");
const exp = {};
for (const label of ["SVG", "PNG", "Mermaid file", "Architecture document"]) {
  await page.locator(".export-btn").click();
  const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 15000 }), page.locator(".export-item", { hasText: new RegExp(`^${label}`) }).click()]);
  const file = path.join(outDir, dl.suggestedFilename());
  await dl.saveAs(file);
  const buf = readFileSync(file);
  exp[label] = { name: dl.suggestedFilename(), bytes: buf.length, head: buf.subarray(0, 16).toString(label === "PNG" ? "hex" : "utf8").replace(/\s+/g, " ") };
}
await page.locator(".export-btn").click();
await page.locator(".export-item", { hasText: "Copy Mermaid" }).click();
await page.waitForTimeout(300);
exp.clipboard = (await page.evaluate(() => navigator.clipboard.readText())).split("\n").slice(0, 2);
report.export = exp;

// --- H: compare with the last commit -------------------------------------------
await page.goto(`${origin}/?project=${project}`, { waitUntil: "domcontentloaded" });
await page.waitForSelector('.arch-canvas[data-ready="1"] .arch-node', { timeout: 20000 });
await page.locator(".btn", { hasText: "Compare" }).click();
await page.locator(".export-item", { hasText: "With the last commit" }).click();
await page.waitForSelector(".compare-bar", { timeout: 15000 });
await page.waitForTimeout(800);
report.compare = await page.evaluate(() => ({
  bar: document.querySelector(".compare-bar")?.textContent,
  added: [...document.querySelectorAll(".arch-node.is-diff-added .arch-node-name")].map((n) => n.textContent),
  removed: [...document.querySelectorAll(".arch-node.is-diff-removed .arch-node-name")].map((n) => n.textContent),
  changed: [...document.querySelectorAll(".arch-node.is-diff-changed .arch-node-name")].map((n) => n.textContent),
}));
await page.locator(".compare-bar .link-btn", { hasText: "Details" }).click();
report.compareDetails = (await q(".diff-details"))?.split("\n").slice(0, 8);
await shot("compare");

report.errors = errors;
console.log(JSON.stringify(report, null, 1));
await browser.close();

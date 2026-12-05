// Dev helper: Phase I checks on a running viewer in the installed Chrome:
// empty and invalid maps, the theme switch, and first-render time.
// Usage: node scripts/m5-check.mjs <origin> <out-dir> <ok-project> <empty-project> <invalid-project> [reference-project]
import { mkdirSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const [origin, outDir, okId, emptyId, invalidId, refId] = process.argv.slice(2);
if (!origin || !outDir || !okId || !emptyId || !invalidId) {
  console.error("usage: node scripts/m5-check.mjs <origin> <out-dir> <ok-project> <empty-project> <invalid-project> [reference-project]");
  process.exit(2);
}
mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "light" });
await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin });
// Records when each first-render selector first matches, in page time.
await context.addInitScript(() => {
  const sels = ['.arch-canvas[data-ready="1"] .arch-node', ".seq-step", ".proc-node, .empty-card", ".inv-row"];
  window.__seen = {};
  new MutationObserver(() => {
    for (const s of sels) if (!(s in window.__seen) && document.querySelector(s)) window.__seen[s] = Math.round(performance.now());
  }).observe(document, { subtree: true, childList: true, attributes: true });
});
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
const report = {};
const shot = (name) => page.screenshot({ path: path.join(outDir, `${name}.png`) });
const text = (sel) => page.evaluate((s) => document.querySelector(s)?.textContent?.trim() ?? null, sel);

// --- invalid map --------------------------------------------------------------
await page.goto(`${origin}/?project=${invalidId}`, { waitUntil: "domcontentloaded" });
await page.waitForSelector(".invalid-card", { timeout: 15000 });
report.invalid = {
  intro: await text(".invalid-card > .body"),
  groups: await page.evaluate(() => [...document.querySelectorAll(".invalid-group-title")].map((g) => g.textContent)),
};
await page.locator(".btn", { hasText: "Copy for agent" }).click();
await page.waitForTimeout(200);
report.invalid.clipboard = (await page.evaluate(() => navigator.clipboard.readText())).split("\n").slice(0, 6);
await shot("invalid");

// --- empty map, every tab -----------------------------------------------------
report.empty = {};
for (const view of ["architecture", "processes", "traces", "inventory"]) {
  await page.goto(`${origin}/?project=${emptyId}&view=${view}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".view-tab", { timeout: 15000 });
  await page.waitForTimeout(600);
  report.empty[view] = await page.evaluate(() => (document.querySelector(".empty-card, .stage")?.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 160));
  await shot(`empty-${view}`);
}

// --- theme switch ---------------------------------------------------------------
await page.goto(`${origin}/?project=${okId}`, { waitUntil: "domcontentloaded" });
await page.waitForSelector('.arch-canvas[data-ready="1"] .arch-node', { timeout: 20000 });
const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
report.theme = [{ mode: await page.getAttribute(".theme-toggle", "aria-label"), bg: await bg() }];
for (let i = 0; i < 3; i++) {
  await page.locator(".theme-toggle").click();
  report.theme.push({ mode: await page.getAttribute(".theme-toggle", "aria-label"), attr: await page.evaluate(() => document.documentElement.dataset.theme ?? "(system)"), bg: await bg() });
  if (i === 1) await shot("theme-dark");
}
await page.locator(".theme-toggle").click(); // light again
await page.reload({ waitUntil: "domcontentloaded" });
report.themePersists = await page.evaluate(() => document.documentElement.dataset.theme ?? "(system)");
await page.evaluate(() => localStorage.removeItem("flow-diag:theme"));

// --- first render on the reference map --------------------------------------------
if (refId) {
  report.firstRender = [];
  for (const view of ["architecture", "traces", "processes", "inventory"]) {
    const times = [];
    const sel = { architecture: '.arch-canvas[data-ready="1"] .arch-node', traces: ".seq-step", processes: ".proc-node, .empty-card", inventory: ".inv-row" }[view];
    for (let i = 0; i < 3; i++) {
      await page.goto(`${origin}/?project=${refId}&view=${view}`, { waitUntil: "commit" });
      await page.waitForSelector(sel, { timeout: 20000 });
      // Measured in the page from navigation start (see the init script), so the driver's round trips do not count.
      times.push(await page.evaluate((s) => window.__seen?.[s] ?? null, sel));
    }
    report.firstRender.push({ view, ms: times });
  }
}

report.errors = errors;
console.log(JSON.stringify(report, null, 1));
await browser.close();

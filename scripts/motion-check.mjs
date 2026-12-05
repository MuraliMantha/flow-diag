// Dev helper: checks the architecture view's motion on a running viewer in the installed Chrome:
// opening a container animates boxes to their new place, going back up does too, a save that only
// adds a trace over existing connections keeps every box where it was (and updates the count),
// and reduced motion turns the animation off.
// Usage: node scripts/motion-check.mjs <origin> <out-dir> <project-id> <map.json of that project> <container-id-to-open>
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const [origin, outDir, project, mapFile, open] = process.argv.slice(2);
if (!origin || !outDir || !project || !mapFile || !open) {
  console.error("usage: node scripts/motion-check.mjs <origin> <out-dir> <project-id> <map.json> <container-id>");
  process.exit(2);
}
mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
const report = {};
const errors = [];

async function session(reducedMotion) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion });
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(`${origin}/?project=${project}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('.arch-canvas[data-ready="1"] .arch-node');
  await page.waitForTimeout(400);
  return { context, page };
}
const running = (page) => page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length);
const ready = (page) => page.waitForSelector('.arch-canvas[data-ready="1"]');

// --- open a container, then go back up -----------------------------------------
{
  const { context, page } = await session("no-preference");
  await page.locator(`[data-box="c:${open}"]`).dblclick();
  await ready(page);
  await page.waitForTimeout(120);
  report.openAnimations = await running(page);
  await page.screenshot({ path: path.join(outDir, "motion-mid.png") });
  await page.waitForTimeout(700);
  report.openSettled = await running(page);
  report.openGroup = await page.locator(`.arch-group[data-box="c:${open}"]`).count();
  await page.keyboard.press("Backspace");
  await ready(page);
  await page.waitForTimeout(120);
  report.upAnimations = await running(page);
  await page.waitForTimeout(700);

  // --- a save that only adds a trace over existing connections ---------------------
  const boxes = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll("[data-box]")].map((e) => [e.dataset.box, `${e.style.left},${e.style.top},${e.style.width}`])));
  const before = await boxes();
  const original = readFileSync(mapFile, "utf8");
  const map = JSON.parse(original);
  const copy = structuredClone(map.traces[0]);
  copy.id = `${copy.id}-again`;
  copy.name = `${copy.name} (again)`;
  copy.covers = [];
  delete copy.entry;
  map.traces.push(copy);
  writeFileSync(mapFile, `${JSON.stringify(map, null, 2)}\n`);
  try {
    // The viewer's CSP forbids the evaluated predicates waitForFunction uses, so poll.
    const count = () => page.evaluate(() => document.querySelector(".view-tab:nth-child(3) .view-tab-count")?.textContent);
    for (let i = 0; i < 150 && (await count()) !== String(map.traces.length); i++) await page.waitForTimeout(100);
    report.liveReloaded = (await count()) === String(map.traces.length);
    await page.waitForTimeout(500);
    const after = await boxes();
    report.liveSamePositions = JSON.stringify(before) === JSON.stringify(after);
    report.liveAnimations = await running(page);
  } finally {
    writeFileSync(mapFile, original);
  }
  await context.close();
}

// --- reduced motion -----------------------------------------------------------------
{
  const { context, page } = await session("reduce");
  await page.locator(`[data-box="c:${open}"]`).dblclick();
  await ready(page);
  await page.waitForTimeout(120);
  report.reducedAnimations = await running(page);
  await context.close();
}

report.errors = errors;
console.log(JSON.stringify(report, null, 1));
await browser.close();

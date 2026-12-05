// Dev helper: checks the architecture view of a running viewer in the installed
// Chrome against the Phase D acceptance criteria, and saves screenshots.
// Usage: node scripts/arch-check.mjs <viewer-url-with-project> <out-dir> [select-name] [drill-name]
import { mkdirSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const [url, outDir, selectName, drillName] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: node scripts/arch-check.mjs <url> <out-dir> [select-name] [drill-name]");
  process.exit(2);
}
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, colorScheme: process.env.DARK ? "dark" : "light" });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));

const report = {};
const measure = async (label) => {
  await page.waitForSelector('.arch-canvas[data-ready="1"] .arch-node', { timeout: 20000 });
  await page.waitForTimeout(300);
  const r = await page.evaluate(() => {
    const zoom = parseFloat(document.querySelector(".zoom-value")?.textContent ?? "100") / 100;
    const nodes = [...document.querySelectorAll(".arch-node")];
    const rects = nodes.map((n) => n.getBoundingClientRect());
    let overlaps = 0;
    for (let i = 0; i < rects.length; i++)
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i], b = rects[j];
        if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) overlaps++;
      }
    const name = document.querySelector(".arch-node-name");
    const px = name ? parseFloat(getComputedStyle(name).fontSize) * zoom : 0;
    return {
      crumbs: [...document.querySelectorAll(".crumbs li")].map((l) => l.textContent?.trim()),
      boxes: nodes.length,
      groups: document.querySelectorAll(".arch-group").length,
      edges: document.querySelectorAll(".arch-edge").length,
      zoom: `${Math.round(zoom * 100)}%`,
      labelPx: Math.round(px * 10) / 10,
      overlaps,
      faded: document.querySelectorAll(".arch-node.is-faded").length,
    };
  });
  report[label] = r;
  await page.screenshot({ path: path.join(outDir, `${label}.png`) });
};

await page.goto(url, { waitUntil: "domcontentloaded" });
await measure("L1");

if (selectName) {
  await page.locator(".arch-node", { hasText: selectName }).first().click();
  await measure("L1-selected");
  // Hover a point that is really on a focused line (a path's box centre usually is not).
  const point = await page.evaluate(() => {
    for (const p of document.querySelectorAll(".arch-edge.is-on .arch-edge-hit")) {
      const len = p.getTotalLength();
      const m = p.getScreenCTM();
      if (!m) continue;
      for (const f of [0.5, 0.4, 0.6, 0.3, 0.7]) {
        const at = p.getPointAtLength(len * f);
        const x = at.x * m.a + m.e;
        const y = at.y * m.d + m.f;
        if (document.elementFromPoint(x, y) === p) return { x, y };
      }
    }
    return null;
  });
  if (point) {
    await page.mouse.move(point.x, point.y);
    await page.waitForTimeout(250);
    const tip = page.locator(".arch-tooltip");
    report.tooltip = (await tip.count()) ? ((await tip.textContent()) ?? "").slice(0, 200) : null;
    await page.screenshot({ path: path.join(outDir, "L1-hover.png") });
  }
}

await page.locator(".level-btn", { hasText: "Domains" }).click();
await measure("L2");
if (drillName) {
  await page.locator(".arch-node", { hasText: drillName }).first().dblclick();
  await measure("L3");
  await page.keyboard.press("Backspace");
  await measure("L3-back");
}
await page.locator(".level-btn", { hasText: "Context" }).click();
await measure("L0");

report.errors = errors;
console.log(JSON.stringify(report, null, 1));
await browser.close();

// Dev helper: checks the traces (sequence) and processes (swimlane) views of a
// running viewer in the installed Chrome against the Phase E/F acceptance
// criteria, and saves screenshots.
// Usage: node scripts/views-check.mjs <viewer-origin> <out-dir> <trace-id> <process-id> <process-step-label>
// DARK=1 for the dark colour scheme.
import { mkdirSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const [origin, outDir, traceId, processId, stepLabel] = process.argv.slice(2);
if (!origin || !outDir || !traceId || !processId || !stepLabel) {
  console.error("usage: node scripts/views-check.mjs <origin> <out-dir> <trace-id> <process-id> <process-step-label>");
  process.exit(2);
}
mkdirSync(outDir, { recursive: true });

const listed = await (await fetch(`${origin}/api/projects`)).json();
const projects = Array.isArray(listed) ? listed : listed.projects;
const project = process.env.PROJECT ?? projects.find((p) => p.status === "ok")?.id;
const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, colorScheme: process.env.DARK ? "dark" : "light" });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
const report = {};
const shot = (name) => page.screenshot({ path: path.join(outDir, `${name}.png`) });

// --- trace -------------------------------------------------------------------
await page.goto(`${origin}/?project=${project}&view=traces&trace=${traceId}`, { waitUntil: "domcontentloaded" });
await page.waitForSelector(".seq-step", { timeout: 15000 });
await page.waitForTimeout(300);
report.trace = await page.evaluate(() => {
  const heads = [...document.querySelectorAll(".seq-head")].map((h) => ({ name: h.querySelector(".arch-node-name")?.textContent, r: h.getBoundingClientRect() }));
  const b = document.querySelector(".seq-boundary rect")?.getBoundingClientRect();
  const zoom = parseFloat(document.querySelector(".zoom-value")?.textContent ?? "100") / 100;
  return {
    participants: heads.map((h) => h.name),
    outside: b ? heads.filter((h) => h.r.left + h.r.width / 2 > b.right || h.r.left + h.r.width / 2 < b.left).map((h) => h.name) : null,
    steps: document.querySelectorAll(".seq-step").length,
    asyncSteps: document.querySelectorAll(".seq-step.is-async").length,
    breaks: [...document.querySelectorAll(".seq-break")].length,
    likely: document.querySelectorAll(".seq-step.is-likely").length,
    returns: document.querySelectorAll(".seq-return").length,
    zoom: `${Math.round(zoom * 100)}%`,
    labelPx: Math.round(parseFloat(getComputedStyle(document.querySelector(".seq-label")).fontSize) * zoom * 10) / 10,
  };
});
await shot("trace");
await page.keyboard.press("ArrowRight");
await page.waitForTimeout(250);
report.traceStep1 = await page.evaluate(() => ({
  on: document.querySelector(".seq-step.is-on")?.getAttribute("data-step"),
  inspector: document.querySelector(".inspector .panel-title")?.textContent,
  editorLinks: [...document.querySelectorAll('.inspector a[href^="vscode:"]')].map((a) => a.getAttribute("href")),
  business: [...document.querySelectorAll(".inspector .chips .chip")].map((c) => c.textContent),
  url: location.search,
}));
await shot("trace-step1");

// A: show on the architecture map.
await page.keyboard.press("a");
await page.waitForSelector('.arch-canvas[data-ready="1"] .arch-node', { timeout: 20000 });
await page.waitForTimeout(300);
report.onArchitecture = await page.evaluate(() => ({
  banner: document.querySelector(".arch-trace-banner")?.textContent,
  stepLabels: [...document.querySelectorAll(".arch-edge-label.is-step text")].map((t) => t.textContent),
  litEdges: document.querySelectorAll(".arch-edge.is-on").length,
  faded: document.querySelectorAll(".arch-node.is-faded").length,
  url: location.search,
}));
await shot("trace-on-architecture");

// --- process -----------------------------------------------------------------
await page.goto(`${origin}/?project=${project}&view=processes&process=${processId}`, { waitUntil: "domcontentloaded" });
await page.waitForSelector(".proc-node", { timeout: 15000 });
await page.waitForTimeout(300);
report.process = await page.evaluate(() => {
  const nodes = [...document.querySelectorAll(".proc-node")].map((n) => n.getBoundingClientRect());
  let overlaps = 0;
  for (let i = 0; i < nodes.length; i++)
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i], b = nodes[j];
      if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) overlaps++;
    }
  const zoom = parseFloat(document.querySelector(".zoom-value")?.textContent ?? "100") / 100;
  return {
    header: document.querySelector(".proc-trigger")?.textContent,
    rules: [...document.querySelectorAll(".proc-rules li")].map((l) => l.textContent),
    lanes: [...document.querySelectorAll(".proc-lane-head")].map((l) => l.textContent),
    nodes: nodes.length,
    decisions: document.querySelectorAll(".proc-shape.proc-decision").length,
    branches: [...document.querySelectorAll(".proc-branch text")].map((t) => t.textContent),
    failures: document.querySelectorAll(".proc-shape.proc-failure").length,
    overlaps,
    zoom: `${Math.round(zoom * 100)}%`,
    labelPx: Math.round(parseFloat(getComputedStyle(document.querySelector(".proc-node-label")).fontSize) * zoom * 10) / 10,
  };
});
await shot("process");

// Play two steps along the happy path.
await page.keyboard.press("Space");
await page.waitForTimeout(2000);
report.play = await page.evaluate(() => ({ selected: document.querySelector(".proc-node.is-selected")?.textContent, pos: document.querySelector(".player-pos")?.textContent }));
await page.keyboard.press("Space");

// Click the business step and follow "How it works".
await page.locator(".proc-node", { hasText: stepLabel }).first().click();
await page.waitForTimeout(200);
report.howItWorks = await page.evaluate(() => ({
  title: document.querySelector(".inspector .panel-title")?.textContent,
  trace: document.querySelector(".impl-trace")?.textContent,
  steps: [...document.querySelectorAll(".impl-step")].map((s) => s.textContent),
}));
await shot("process-step");
await page.locator(".impl-open").first().click();
await page.waitForSelector(".seq-step", { timeout: 15000 });
await page.waitForTimeout(400);
report.openedTrace = await page.evaluate(() => ({
  title: document.querySelector(".stage-title h1")?.textContent,
  marked: [...document.querySelectorAll(".seq-step.is-marked")].map((s) => s.getAttribute("data-step")),
  bands: document.querySelectorAll(".seq-band").length,
  url: location.search,
}));
await shot("process-to-trace");

// P from a trace step goes back to the business process.
await page.keyboard.press("ArrowRight");
await page.keyboard.press("p");
await page.waitForSelector(".proc-node", { timeout: 15000 });
report.backToProcess = await page.evaluate(() => ({ selected: document.querySelector(".proc-node.is-selected")?.textContent, url: location.search }));

report.errors = errors;
console.log(JSON.stringify(report, null, 1));
await browser.close();

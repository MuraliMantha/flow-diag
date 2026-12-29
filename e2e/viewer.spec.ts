import AxeBuilder from "@axe-core/playwright";
import { expect, test as base, type Page } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

/** Every test fails on a script error, a console error or a blocked resource. */
const test = base.extend<{ id: string }>({
  page: async ({ page }, use) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    await page.addInitScript(() => !sessionStorage.getItem("fresh") && (localStorage.setItem("flow-diag:tour", "done"), localStorage.getItem("flow-diag:mode") ?? localStorage.setItem("flow-diag:mode", "technical")));
    await use(page);
    expect(errors).toEqual([]);
  },
  id: async ({ request }, use) => {
    const { projects } = (await (await request.get("/api/projects")).json()) as { projects: Array<{ id: string; name: string }> };
    await use(projects.find((p) => p.name === "Big Example")!.id);
  },
});

const VIEWS: Record<string, string> = {
  home: "",
  "big picture": "level=0",
  "what runs": "level=1",
  "a selected part": "level=1&sel=c:main-api",
  "business areas": "level=2",
  "a selected area": "level=2&sel=d:billing-subscriptions",
  "code modules": "level=3&focus=accounts-sign-in",
  journey: "view=processes&process=journey-0",
  "a journey step": "view=processes&process=journey-0&node=save",
  code: "view=traces&trace=trace-0",
  "a code step": "view=traces&trace=trace-0&step=3",
  "entry points": "view=inventory",
};
const READY = ".home, .canvas[data-ready='1'] .canvas-content, .inv-row";

async function go(page: Page, id: string, query = "") {
  await page.goto(`/?project=${id}&${query}`);
  await page.locator(READY).first().waitFor();
  await page.waitForTimeout(250);
}
const laptop = (page: Page) => page.viewportSize()!.width < 1400;

for (const [name, query] of Object.entries(VIEWS)) {
  test(`${name}: readable, nothing cut, accessible`, async ({ page, id }) => {
    await go(page, id, query);
    const found = await page.evaluate(() => {
      const small: string[] = [];
      const cut: string[] = [];
      const content = document.querySelector(".canvas-content");
      const zoom = content ? new DOMMatrix(getComputedStyle(content).transform).a : 1;
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) {
        const el = walk.currentNode.parentElement!;
        if (!walk.currentNode.textContent!.trim() || !el.checkVisibility() || el.closest(".sr-only, script, style")) continue;
        const size = parseFloat(getComputedStyle(el).fontSize) * (el.closest(".canvas-content") ? zoom : 1);
        // Labels open at 11px or more; the small technical line under a name may be a little smaller.
        if (size < (el.closest(".canvas-content") ? 9 : 10.9)) small.push(`${size.toFixed(1)}px ${walk.currentNode.textContent}`);
      }
      for (const el of document.querySelectorAll<HTMLElement>(".proc-node, .proc-node-label, .arch-node-name, .seq-head, .home-card, .view-tab")) {
        if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) if (getComputedStyle(el).display !== "inline") cut.push(el.textContent!);
      }
      return { small, cut, sideways: document.documentElement.scrollWidth > innerWidth };
    });
    expect(found).toEqual({ small: [], cut: [], sideways: false });
    // The table repeats one row 800 times: a short list is enough for the accessibility scan.
    if (name === "entry points") await page.locator(".inv input[type=search], .inventory input[type=search], main input[type=search]").first().fill("77-1");
    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(" | ")}`)).toEqual([]);
  });
}

test("at least 8 in 10 journeys fit the width at a readable size", async ({ page, id }) => {
  let fit = 0;
  for (let i = 0; i < 10; i++) {
    await go(page, id, `view=processes&process=journey-${i}`);
    fit += Number(await page.locator(".canvas-viewport").evaluate((e) => e.scrollWidth <= e.clientWidth));
  }
  expect(fit).toBeGreaterThanOrEqual(8);
});

test("home leads to a journey, an area, a part and back", async ({ page, id }) => {
  await go(page, id);
  await page.locator(".home-card").first().click();
  await expect(page.locator(".proc-node").first()).toBeVisible();
  await page.locator('[data-tab="home"]').click();
  await page.locator(".home-area").first().click();
  await expect(page.locator(".arch-canvas")).toBeVisible();
  await page.locator('[data-tab="home"]').click();
  await page.locator(".home-built .chip", { hasText: "Main API" }).click();
  await expect(page.locator(".arch-node.is-selected")).toContainText("Main API");
  await page.locator('[data-tab="home"]').click();
  await page.locator(".home-search").click();
  await page.keyboard.type("journey");
  await expect(page.locator(".gsearch input")).toBeFocused();
});

test("both side panels fold away, resize and are remembered", async ({ page, id }) => {
  await go(page, id, "view=processes&process=journey-0");
  await page.keyboard.press("[");
  if (!laptop(page)) await page.keyboard.press("]");
  await expect(page.locator(".side-body")).toHaveCount(0);
  const share = await page.locator(".canvas-viewport").evaluate((e) => (e.clientWidth * e.clientHeight) / (innerWidth * innerHeight));
  expect(share).toBeGreaterThan(0.8);
  await page.reload();
  await page.locator(READY).first().waitFor();
  await expect(page.locator(".side-body")).toHaveCount(0);
  await page.getByRole("button", { name: "Show journeys" }).click();
  const grip = page.locator(".side-left .side-grip");
  const before = await page.locator(".side-left .side-body").evaluate((e) => e.clientWidth);
  await grip.focus();
  await page.keyboard.press("ArrowRight");
  expect(await page.locator(".side-left .side-body").evaluate((e) => e.clientWidth)).toBe(before + 16);
});

test("on a small screen the details open over the diagram", async ({ page, id }) => {
  test.skip(!laptop(page));
  await go(page, id, "view=processes&process=journey-0");
  await expect(page.locator(".side-right .side-body")).toHaveCount(0);
  await page.locator('[data-node="allowed"]').click();
  await expect(page.locator(".side-right .side-body")).toContainText("Is this person allowed");
  const hidden = async () => {
    const step = (await page.locator('[data-node="allowed"]').boundingBox())!;
    const drawer = (await page.locator(".side-right .side-body").boundingBox())!;
    return Math.max(0, Math.round(step.x + step.width - drawer.x));
  };
  await expect.poll(hidden).toBe(0);
  await page.keyboard.press("Escape");
  await expect(page.locator(".side-right .side-body")).toHaveCount(0);
});

test("only the diagram, and back", async ({ page, id }) => {
  await go(page, id, "level=1");
  await page.keyboard.press("f");
  await expect(page.locator(".topbar")).toBeHidden();
  await expect(page.locator(".side-left")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(page.locator(".topbar")).toBeVisible();
  await page.getByRole("button", { name: "Only the diagram" }).click();
  await page.getByRole("button", { name: "Show everything again" }).click();
  await expect(page.locator(".topbar")).toBeVisible();
});

test("other ways start folded and open where they happen", async ({ page, id }) => {
  await go(page, id, "view=processes&process=journey-0");
  await expect(page.locator('[data-node="refused"]')).toHaveCount(0);
  await page.locator(".proc-fold").first().click();
  await expect(page.locator('[data-node="refused"]')).toBeVisible();
  await page.getByRole("button", { name: "Every way", exact: true }).click();
  await expect(page.locator('[data-node="expired"]')).toBeAttached();
  await expect(page.locator(".proc-fold")).toHaveCount(0);
});

test("a clicked box shows a card beside it when the details are closed", async ({ page, id }) => {
  for (const [query, box, says] of [["view=processes&process=journey-0", '[data-node="save"]', "is saved"], ["view=traces&trace=trace-0", '[data-step="2"]', "The app takes care"], ["level=1", '[data-id="c:main-api"], .arch-node:has-text("Main API")', "Main API of the platform"]] as const) {
    await go(page, id, query);
    if (laptop(page)) {
      await page.locator(box).first().click();
      await page.getByRole("button", { name: "Hide details" }).first().click();
      await expect(page.locator(".side-right .side-body")).toHaveCount(0);
    } else {
      if (await page.locator(".side-right .side-body").count()) await page.keyboard.press("]");
      await page.locator(box).first().click();
    }
    const card = page.locator(".peek");
    await expect(card).toContainText(says);
    await page.waitForTimeout(450);
    const [a, b] = [(await card.boundingBox())!, (await page.locator('.canvas-content [aria-pressed="true"]').first().boundingBox())!];
    expect(a.x + a.width <= b.x + 1 || b.x + b.width <= a.x + 1 || a.y + a.height <= b.y + 1 || b.y + b.height <= a.y + 1, `${query}: the card leaves the box free`).toBe(true);
    await card.getByRole("button", { name: "All details" }).click();
    await expect(page.locator(".side-right .side-body")).toBeVisible();
    await expect(card).toHaveCount(0);
    await page.keyboard.press("Escape");
  }
});

test("entry points read as sentences, by business area", async ({ page, id }) => {
  await go(page, id, "view=inventory");
  await expect(page.locator(".inv-group").first()).toContainText("Accounts & Sign-in");
  await expect(page.locator(".inv-row .inv-plain").first()).toContainText("here.");
  await page.locator(".inv-group button").first().click();
  await expect(page.locator(".inv-group").nth(1)).toContainText("Billing");
  await page.locator("main input[type=search]").fill("/177-1");
  await expect(page.locator(".inv-row")).toHaveCount(1);
});

test("a link to a folded failure shows it", async ({ page, id }) => {
  await go(page, id, "view=processes&process=journey-0&node=refused");
  await expect(page.locator('[data-node="refused"].is-selected')).toBeVisible();
});

test("links made with older versions still open", async ({ page, id }) => {
  await go(page, id, "level=2&sel=d:billing-subscriptions@main-api");
  await expect(page.locator(".arch-node.is-selected")).toContainText("Billing");
  await go(page, id, "sel=c:main-api");
  await expect(page.locator(".arch-canvas")).toBeVisible();
});

test("play walks through a journey, and a step leads to its code", async ({ page, id }) => {
  await go(page, id, "view=processes&process=journey-0");
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
  await expect(page.locator('[data-node="save"].is-selected')).toBeVisible();
  await page.getByRole("button", { name: /See the code for/ }).click();
  await expect(page.locator(".seq-step.is-marked").first()).toBeVisible();
  await page.keyboard.press("p");
  await expect(page.locator(".proc-canvas")).toBeVisible();
});

test("business areas draw lines for the selected card only, without moving a card", async ({ page, id }) => {
  await go(page, id, "level=2");
  await expect(page.locator(".arch-edge")).toHaveCount(0);
  const at = () => page.locator(".arch-node").evaluateAll((els) => els.map((e) => [(e as HTMLElement).style.left, (e as HTMLElement).style.top].join()));
  const before = await at();
  await page.locator(".arch-node", { hasText: "Billing" }).click();
  await expect(page.locator(".arch-edge").first()).toBeAttached();
  expect(await at()).toEqual(before);
});

test("double-click opens a part, Backspace goes back", async ({ page, id }) => {
  await go(page, id, "level=1");
  await page.locator(".arch-node", { hasText: "Main API" }).dblclick();
  await expect(page.locator("h1.crumb")).toContainText("Main API");
  await page.keyboard.press("Backspace");
  await expect(page.locator("h1.crumb")).toHaveText("What runs");
});

test("the tour runs once, can be skipped and started again", async ({ page, id }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("fresh")) localStorage.removeItem("flow-diag:tour");
    sessionStorage.setItem("fresh", "1");
  });
  await go(page, id);
  const tour = page.locator(".tour");
  await expect(tour).toContainText("1 of 4");
  for (const what of [".arch-canvas", ".proc-canvas", ".seq-step"]) {
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.locator(what).first()).toBeVisible();
  }
  await page.getByRole("button", { name: "Done" }).click();
  await expect(tour).toHaveCount(0);
  await go(page, id);
  await expect(tour).toHaveCount(0);
  await page.keyboard.press("?");
  await page.locator(".help").getByRole("button", { name: "Take the tour" }).click();
  await expect(tour).toContainText("1 of 4");
  await page.getByRole("button", { name: "Skip" }).click();
  await expect(tour).toHaveCount(0);
});

test("the exports download", async ({ page, id }, info) => {
  await go(page, id, "view=processes&process=journey-0");
  for (const [label, start] of [["SVG", "<svg"], ["PNG", "\u0089PNG"], ["Mermaid file", "flowchart"], ["Test checklist", "# Test checklist"], ["Architecture document", "#"]] as const) {
    await page.locator(".export-btn").click();
    const [file] = await Promise.all([page.waitForEvent("download"), page.locator(".export-item", { hasText: new RegExp(`^${label}`) }).click()]);
    const to = info.outputPath(file.suggestedFilename());
    await file.saveAs(to);
    expect(readFileSync(to, "latin1").slice(0, 400)).toContain(start);
  }
});

test("comparing with an older map shows what changed", async ({ page, id, request }) => {
  const { map } = (await (await request.get(`/api/map/${id}`)).json()) as { map: { containers: Array<{ name: string }> } };
  map.containers.find((c) => c.name === "Main API")!.name = "Old API";
  await go(page, id, "level=1");
  await page.locator('input[type="file"]').setInputFiles({ name: "old.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(map)) });
  await expect(page.locator(".compare-bar")).toBeVisible();
  await expect(page.locator(".arch-node.is-diff-changed")).toContainText("Main API");
});

test("a saved change shows up without moving the picture", async ({ page, id, request }, info) => {
  const { projects } = (await (await request.get("/api/projects")).json()) as { projects: Array<{ root: string; name: string }> };
  const file = path.join(projects.find((p) => p.name === "Big Example")!.root, ".flow-diag", "map.json");
  await go(page, id, "level=1&sel=c:maps-and-addresses");
  const at = () => page.locator(".arch-node").evaluateAll((els) => els.map((e) => (e as HTMLElement).style.cssText));
  const before = await at();
  const map = JSON.parse(readFileSync(file, "utf8")) as { containers: Array<{ id: string; summary: string }> };
  const text = `Checked by ${info.project.name}.`;
  map.containers.find((c) => c.id === "maps-and-addresses")!.summary = text;
  writeFileSync(file, JSON.stringify(map, null, 2));
  await expect(page.locator(".inspector")).toContainText("Checked by ");
  expect(await at()).toEqual(before);
});

test("an empty map says what to do on every page", async ({ page, id, request }) => {
  const body = (await (await request.get(`/api/map/${id}`)).json()) as { map: Record<string, unknown> };
  for (const k of ["actors", "containers", "domains", "modules", "edges", "processes", "traces", "inventory"]) body.map[k] = [];
  await page.route(`**/api/map/${id}`, (r) => r.fulfill({ json: body }));
  await page.goto(`/?project=${id}`);
  for (const tab of ["home", "architecture", "processes", "traces"]) {
    await page.locator(`[data-tab="${tab}"]`).click();
    await expect(page.locator("main, .empty-card").first()).toContainText("/flow-diag:map");
  }
});

test("a broken map lists its problems instead of a half picture", async ({ page, id, request }) => {
  const { project, file } = (await (await request.get(`/api/map/${id}`)).json()) as { project: object; file: string };
  await page.route(`**/api/map/${id}`, (r) => r.fulfill({ json: { project, file, status: "invalid", errors: ["containers[0].kind (container 'api'): Invalid option"] } }));
  await page.goto(`/?project=${id}`);
  await expect(page.locator(".invalid-card")).toContainText("api");
  await expect(page.getByRole("button", { name: "Copy for agent" })).toBeVisible();
});

test("boxes glide between levels, unless reduced motion is on", async ({ page, id }) => {
  const moved = async () => {
    await go(page, id, "level=0");
    await page.evaluate(() => {
      const w = window as unknown as { moves: number };
      w.moves = 0;
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (...a: Parameters<typeof animate>) {
        w.moves++;
        return animate.apply(this, a);
      };
    });
    await page.locator(".side-left").getByRole("tab", { name: /^What runs/ }).click();
    await expect(page.locator(".arch-node", { hasText: "Main API" })).toBeVisible();
    await page.waitForTimeout(300);
    return page.evaluate(() => (window as unknown as { moves: number }).moves);
  };
  await page.emulateMedia({ reducedMotion: "no-preference" });
  expect(await moved()).toBeGreaterThan(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await moved()).toBe(0);
});

test("a large map opens quickly", async ({ page, id }) => {
  for (const query of [VIEWS["what runs"], VIEWS.journey, VIEWS.code]) {
    await go(page, id, query);
    const ms = await page.evaluate(() => performance.getEntriesByType("paint").find((e) => e.name === "first-contentful-paint")!.startTime);
    expect(ms).toBeLessThan(3000);
  }
});

test("changed code: review list, code beside a step, and link repair", async ({ page, request }, info) => {
  const { projects } = (await (await request.get("/api/projects")).json()) as { projects: Array<{ id: string; name: string }> };
  const id = projects.find((p) => p.name === `Small ${info.project.name}`)!.id;
  await go(page, id);
  const note = page.locator(".home-changed");
  await expect(note).toContainText("1 journey to review");
  await note.getByRole("button", { name: "See which" }).click();
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);
  await note.getByRole("button", { name: "Buyer: cancel" }).click();
  await expect(page.locator(".chip-changed")).toBeVisible();

  await page.locator(".health-btn").click();
  await page.locator(".stale-badge").click();
  await page.getByRole("button", { name: "Repair links" }).click();
  await expect(page.locator(".repair-list li")).toHaveCount(4);
  await page.getByRole("button", { name: "Move 4 links" }).click();
  await expect(page.locator(".stale-badge")).toHaveCount(0);

  await go(page, id, "view=traces&trace=cancel&step=1");
  await page.getByRole("button", { name: "Show the code of orders.py:65" }).click();
  await expect(page.locator(".code-lines .is-cited")).toContainText("def cancel_order");
  const scan = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect(scan.violations.map((v) => v.id)).toEqual([]);
});

const SIMPLE: Record<string, string> = {
  home: "",
  journey: "view=processes&process=journey-0",
  "an open step": "view=processes&process=journey-0&node=save",
  "how it is built": "level=1",
};
const simply = async (page: Page, id: string, query = "") => {
  await page.addInitScript(() => sessionStorage.getItem("chosen") || (localStorage.setItem("flow-diag:mode", "simple"), sessionStorage.setItem("chosen", "1")));
  await page.goto(`/?project=${id}&${query}`);
  await page.locator(".role, .read-item, .part").first().waitFor();
  await page.waitForTimeout(250);
};
for (const [name, query] of Object.entries(SIMPLE)) {
  test(`simple ${name}: no code words, accessible, fits`, async ({ page, id }) => {
    await simply(page, id, query);
    if (name === "how it is built") await page.locator(".part").nth(1).click();
    const text = await page.locator("body").innerText();
    expect(text.match(/\b(GET|POST|PUT|PATCH|DELETE) \/|\w+\(\)|\b[a-z]+_[a-z_]+\b|\b[A-Z][a-z]+(?:[A-Z][a-z]+)+\.\w+|\.(py|ts|tsx)\b/g)).toBeNull();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(" | ")}`)).toEqual([]);
  });
}

test("simple is the default; Technical keeps the place and is remembered", async ({ page, id }) => {
  await simply(page, id, "view=processes&process=journey-0");
  await page.locator(".read-step").nth(2).click();
  await expect(page.locator(".read-card")).toBeVisible();
  const at = new URL(page.url()).searchParams.get("node");
  expect(at).toBeTruthy();
  await page.getByRole("button", { name: "Technical", exact: true }).click();
  await expect(page.locator(".proc-node.is-selected")).toHaveAttribute("data-node", at!);
  await page.reload();
  await expect(page.locator('[data-tab="traces"]')).toBeVisible();
  await page.getByRole("button", { name: "Simple", exact: true }).click();
  await expect(page.locator(".read-card")).toBeVisible();
  await expect(page.locator('[data-tab="traces"]')).toHaveCount(0);
});

test("eight tabs load at once and all get live updates over one connection", async ({ page, id, context, request }) => {
  await go(page, id);
  const more = await Promise.all(Array.from({ length: 7 }, () => context.newPage()));
  await Promise.all(more.map((p) => p.goto(`/?project=${id}`)));
  await Promise.all(more.map((p) => p.locator(".home").waitFor({ timeout: 10_000 })));
  await expect.poll(async () => ((await (await request.get("/api/health")).json()) as { viewers: number }).viewers).toBeLessThanOrEqual(2);
  await expect(more[6]!.locator(".link-state")).toHaveCount(0);
  // The tab that listens goes away: another takes over.
  await page.close();
  await more[0]!.waitForTimeout(500);
  await expect(more[6]!.locator(".link-state")).toHaveCount(0);
  await Promise.all(more.map((p) => p.close()));
});

test("the top bar fits every common window, with the longest status", async ({ page, id }) => {
  await page.route("**/api/changes/*", async (r) => {
    const res = await r.fetch();
    await r.fulfill({ response: res, json: { ...(await res.json()), tracked: false, why: "x" } });
  });
  for (const mode of ["technical", "simple"]) {
    await go(page, id);
    await page.getByRole("button", { name: mode === "simple" ? "Simple" : "Technical", exact: true }).click();
    await expect(page.locator(".health-btn")).toContainText("Not checked");
    // Letters wider than on this computer, as on some Linux systems.
    for (const font of ["", "Verdana, 'DejaVu Sans', sans-serif"]) for (const width of [1024, 1100, 1280, 1366, 1440, 1510, 1536, 1601, 1700, 1920]) {
      await page.evaluate((f) => document.documentElement.style.setProperty("--font-sans", f || "system-ui, sans-serif"), font);
      await page.setViewportSize({ width, height: 800 });
      const over = await page.evaluate(() => Math.round([...document.querySelectorAll(".topbar > *")].reduce((m, e) => Math.max(m, e.getBoundingClientRect().right), 0) - innerWidth));
      expect(over, `${mode} at ${width} ${font}`).toBeLessThanOrEqual(0);
    }
  }
});

test("before you change this: the brief is shown and copied", async ({ page, id, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await go(page, id, "view=processes&process=journey-0");
  if (laptop(page)) await page.keyboard.press("]");
  await page.locator(".before-change > summary").click();
  await expect(page.locator(".before-text")).toContainText("Rules that must stay true");
  await page.locator(".before-change button").click();
  await expect(page.locator(".before-change [role=status]")).toHaveText("Copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("# Before you change:");
});

test("the shared page works as a file, without a server or any request", async ({ page, id, request }, info) => {
  const { projects } = (await (await request.get("/api/projects")).json()) as { projects: Array<{ id: string; root: string }> };
  const file = info.outputPath("share.html");
  execFileSync(process.execPath, ["dist/cli.js", "publish", "--anyway", "--project", projects.find((p) => p.id === id)!.root, "--out", file], { stdio: "pipe" });
  const asked: string[] = [];
  page.on("request", (r) => asked.push(r.url()));
  await page.goto(pathToFileURL(file).href);
  await page.locator(".home-card").first().click();
  await expect(page.locator(".read-step").first()).toBeVisible();
  await expect(page.locator(".proc-node").first()).toBeVisible();
  await page.locator(".read-step").first().click();
  await expect(page.getByText("See the technical details")).toHaveCount(0);
  const check = async () => expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze()).violations.map((v) => v.id)).toEqual([]);
  await check();
  await page.getByRole("button", { name: "How it is built" }).first().click();
  await expect(page.locator(".part").first()).toBeVisible();
  await check();
  await page.goBack();
  await expect(page.locator(".read-step").first()).toBeVisible();
  expect(asked.filter((u) => !u.startsWith("file:") && !u.startsWith("data:"))).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  await page.screenshot({ path: info.outputPath("share.png") });
});

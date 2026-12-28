import { defineConfig } from "@playwright/test";

/** Every test runs on a laptop screen in light and on a large screen in dark. */
export default defineConfig({
  testDir: ".",
  outputDir: "results",
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  // A retried test is still listed as "flaky" in the report.
  retries: 1,
  timeout: 30_000,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:4597",
    // Locally the installed Chrome; in CI the browser that Playwright installs.
    ...(process.env.CI ? {} : { channel: "chrome" }),
    screenshot: "only-on-failure",
    reducedMotion: "reduce",
  } as never,
  projects: [
    { name: "laptop-light", use: { viewport: { width: 1366, height: 768 }, colorScheme: "light" } },
    { name: "desktop-dark", use: { viewport: { width: 1880, height: 1060 }, colorScheme: "dark" } },
  ],
  webServer: { command: "npx tsx e2e/serve.ts", cwd: "..", url: "http://127.0.0.1:4597/api/projects", reuseExistingServer: false, timeout: 30_000 },
});

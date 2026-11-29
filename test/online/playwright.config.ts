import { defineConfig } from "@playwright/test";

/**
 * Online play against a running deployment: `npm run check:online`. Nothing
 * here starts a server; ONLINE_BASE_URL names the one to check.
 */
export default defineConfig({
  testDir: ".",
  forbidOnly: true,
  outputDir: "../../test-artifacts/online-results",
  timeout: 180000,
  expect: { timeout: 20000 },
  retries: 0,
  workers: 1,
  reporter: [["list"]],
  use: {
    headless: true,
    // The app follows the browser's language; the checks read English.
    locale: "en-US",
    baseURL: process.env.ONLINE_BASE_URL,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
});

import { defineConfig } from "@playwright/test";

const frontendPort = Number(process.env.PW_FRONTEND_PORT ?? 5176);
const backendPort = Number(process.env.PW_BACKEND_PORT ?? 3011);
const backendSitePort = Number(process.env.PW_BACKEND_SITE_PORT ?? 3021);
const frontendUrl = `http://localhost:${frontendPort}`;
const backendUrl = `http://localhost:${backendPort}`;

export default defineConfig({
  testDir: "test/ui-smoke",
  forbidOnly: true,
  outputDir: "test-artifacts/test-results",
  use: {
    headless: true,
    // The app follows the browser's language; the checks read English.
    locale: "en-US",
    baseURL: frontendUrl,
    // A new player's welcome shows once; tests start past it, except the
    // welcome's own (welcome.spec.ts).
    storageState: {
      cookies: [],
      origins: [
        {
          origin: frontendUrl,
          localStorage: [{ name: "welcomed", value: "true" }],
        },
      ],
    },
    screenshot: "only-on-failure",
    // A trace and a screenshot show a failure; recording video of every test costs
    // CPU in all four workers.
    video: "off",
    trace: "retain-on-failure",
    launchOptions: {
      args: ["--mute-audio", "--autoplay-policy=no-user-gesture-required"],
    },
    contextOptions: {
      // Mute audio in the browser context
      permissions: [],
    },
  },
  expect: {
    timeout: 10000,
  },
  timeout: 60000,
  // Per-test timeouts catch hangs; this only bounds a runaway suite, with
  // headroom for slower CI runners and loaded machines.
  globalTimeout: 1200000,
  workers: 4, // Chromium handles parallelization well
  retries: 0, // No retries to save time (tests should be stable)
  fullyParallel: true, // Run tests in parallel across files
  reporter: [
    ["list"],
    [
      "html",
      {
        outputFolder: "test-artifacts/playwright-report",
        open: "never",
      },
    ],
  ],
  webServer: [
    {
      command: `node scripts/convex-test-backend.mjs --port ${backendPort} --site-port ${backendSitePort} --dir test-artifacts/convex-test-backend`,
      wait: { stdout: /ready: / },
      reuseExistingServer: false,
      timeout: 180000,
    },
    // The tests load the production build, as the app ships it: its CSS
    // minifier rewrites rules the dev server keeps as written. The build
    // ignores frontend/.env, as the APK's does.
    {
      command: `VITE_CONVEX_URL=${backendUrl} frontend/node_modules/.bin/vite build frontend --mode offline-android --outDir ../test-artifacts/ui-smoke-build --emptyOutDir --logLevel warn && frontend/node_modules/.bin/vite preview frontend --mode offline-android --outDir ../test-artifacts/ui-smoke-build --port ${frontendPort} --strictPort`,
      url: frontendUrl,
      reuseExistingServer: false,
      timeout: 120000,
    },
  ],
  projects: [
    {
      name: "chromium",
      use: {
        browserName: "chromium",
      },
    },
    // Firefox and WebKit skipped for fast local development
    // Run full cross-browser suite with: npx playwright test --project=chromium --project=firefox --project=webkit
    // {
    //   name: "firefox",
    //   use: {
    //     browserName: "firefox",
    //   },
    //   timeout: 150000,
    // },
    // {
    //   name: "webkit",
    //   use: {
    //     browserName: "webkit",
    //   },
    // },
  ],
});

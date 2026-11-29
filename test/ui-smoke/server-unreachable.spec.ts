import { test, expect } from "@playwright/test";
import { assertNoConsoleErrors, trackConsoleMessages } from "./helpers";

/**
 * A build with a server that cannot be reached: Home opens without waiting
 * for it, says the app is offline, and Play runs the game against bots on
 * the device.
 */
test("with the server out of reach, Home opens and Play runs on the device", async ({
  page,
}) => {
  const errors = trackConsoleMessages(page);
  // A refused connection, as the browser reports one: an error, then a close.
  await page.addInitScript(() => {
    const Native = window.WebSocket;
    window.WebSocket = class extends Native {
      constructor(url: string | URL, protocols?: string | string[]) {
        if (!String(url).includes("/socket.io/")) {
          super(url, protocols);
          return;
        }
        super("ws://127.0.0.1:9/", protocols);
      }
    };
  });
  await page.route(/\/(active-games|config)(\?|$)/, (route) => route.abort());

  await page.goto("/");
  await expect(page.getByTestId("game-list")).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId("server-status")).toHaveAttribute(
    "data-state",
    "offline",
    { timeout: 15000 }
  );
  await expect(page.getByTestId("family-offline")).toBeVisible();
  await expect(page.getByText(/Reconnecting/i)).toHaveCount(0);

  await page.getByTestId("game-tile:briscola").click();
  await expect(page.getByTestId("play-offline-note")).toBeVisible();
  await page.getByTestId("play").click();

  await expect(page).toHaveURL(/\/briscola\/local-/, { timeout: 20000 });
  await expect(
    page.locator('[data-testid="pile:P1-hand"] [data-testid^="card:"]').first()
  ).toBeVisible({ timeout: 20000 });
  await expect(page.getByText(/Reconnecting/i)).toHaveCount(0);
  assertNoConsoleErrors(errors, [
    /WebSocket connection to/,
    /Failed to load resource/,
    /Failed to fetch/,
  ]);
});

/**
 * A server still waking up: Play waits for it instead of guessing, then
 * opens the family's table.
 */
test("while the app is connecting, Play waits and then opens a family table", async ({
  page,
}) => {
  const errors = trackConsoleMessages(page);
  let answer = () => {};
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.routeWebSocket(/socket\.io/, async (ws) => {
    await answered;
    ws.connectToServer();
  });

  await page.goto("/");
  await expect(page.getByTestId("game-list")).toBeVisible({ timeout: 15000 });
  await page.getByTestId("game-tile:briscola").click();
  await page.getByTestId("play").click();
  await expect(page.getByTestId("loading-screen")).toContainText(
    "Opening the table"
  );
  await expect(page).not.toHaveURL(/local-/);

  answer();
  await expect(page.getByTestId("fill-with-bots")).toBeVisible({
    timeout: 20000,
  });
  await expect(page).not.toHaveURL(/local-/);
  assertNoConsoleErrors(errors);
});

/**
 * A link to a family table while the server never answers: the table's
 * baize says it is opening, and after a while offers the way back Home.
 */
test("a table that never opens offers the way back to Home", async ({
  page,
}) => {
  await page.routeWebSocket(/socket\.io/, () => {});
  await page.goto("/briscola/never-answers");
  const loading = page.getByTestId("loading-screen");
  await expect(loading).toContainText("Opening the table", {
    timeout: 15000,
  });
  await expect(loading).toContainText(
    "The server may take up to a minute to wake up."
  );
  await loading
    .getByRole("button", { name: "Back to Home" })
    .click({ timeout: 15000 });
  await expect(page.getByTestId("home")).toBeVisible();
  await expect(loading).toHaveCount(0);
});

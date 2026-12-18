import { test, expect, type WebSocketRoute } from "@playwright/test";
import {
  assertNoConsoleErrors,
  goToLobby,
  trackConsoleMessages,
} from "./helpers";

/**
 * A build with a server that goes out of reach: Home stays open, says the
 * app is offline, and Play runs the game against bots on the device.
 */
test("with the server out of reach, Home opens and Play runs on the device", async ({
  page,
}) => {
  const errors = trackConsoleMessages(page);
  let reachable = true;
  const sockets: WebSocketRoute[] = [];
  await page.routeWebSocket(/\/api\/.*\/sync/, (ws) => {
    if (!reachable) {
      void ws.close();
      return;
    }
    sockets.push(ws);
    ws.connectToServer();
  });

  await goToLobby(page);
  reachable = false;
  await Promise.all(sockets.map((ws) => ws.close()));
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

/** A server that never answers: the app says offline and Play runs on the device. */
test("a server that was never reachable shows offline and Play runs on the device", async ({
  page,
}) => {
  await page.routeWebSocket(/\/api\/.*\/sync/, (ws) => void ws.close());
  await page.goto("/");
  await expect(page.getByTestId("server-status")).toHaveAttribute(
    "data-state",
    "offline",
    { timeout: 20000 }
  );
  await page.getByTestId("game-tile:briscola").click();
  await page.getByTestId("play").click();
  await expect(page).toHaveURL(/\/briscola\/local-/, { timeout: 20000 });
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
  // A family member, whose sign-in the app keeps across the reload.
  await goToLobby(page);
  await page.routeWebSocket(/\/api\/.*\/sync/, async (ws) => {
    await answered;
    ws.connectToServer();
  });
  await page.reload();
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
  await page.routeWebSocket(/\/api\/.*\/sync/, () => {});
  await page.goto("/briscola/never-answers");
  const loading = page.getByTestId("loading-screen");
  await expect(loading).toContainText("Opening the table", {
    timeout: 15000,
  });
  await loading
    .getByRole("button", { name: "Back to Home" })
    .click({ timeout: 15000 });
  await expect(page.getByTestId("home")).toBeVisible();
  await expect(loading).toHaveCount(0);
});

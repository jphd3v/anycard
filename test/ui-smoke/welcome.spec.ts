import { test, expect, type Page } from "@playwright/test";
import { assertNoConsoleErrors, trackConsoleMessages } from "./helpers";

// Tests: frontend/src/components/Home/Welcome.tsx

// A new player: nothing in the browser yet.
test.use({ storageState: { cookies: [], origins: [] } });

// The test backend signs every guest in at once, which counts as an account
// and ends the welcome; holding that back keeps the player new.
async function holdBackAnonymousSignIn(page: Page): Promise<void> {
  await page.routeWebSocket(/\/api\/.*\/sync/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((message) => {
      if (!String(message).includes('"udfPath":"auth:signIn"')) {
        server.send(message);
      }
    });
    server.onMessage((message) => ws.send(message));
  });
}

test("music is in reach on a small phone and follows the player into Settings", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/?offline=1");
  await page.getByTestId("welcome-lang-fi").click();
  const music = page.getByRole("switch", { name: "Musiikki", exact: true });
  await expect(music).toBeInViewport({ ratio: 1, timeout: 2000 });
  await music.click();
  await page.getByTestId("welcome-play").click();
  await page.getByTestId("account-button").click();
  await expect(music).toBeChecked();
  await expect(
    page.getByRole("slider", { name: "Musiikin voimakkuus" })
  ).toBeInViewport({ ratio: 1 });
});

test("a new player is welcomed once, then Home stays", async ({ page }) => {
  const errors = trackConsoleMessages(page);
  await holdBackAnonymousSignIn(page);
  await page.goto("/");
  const welcome = page.getByTestId("welcome");
  await expect(welcome).toBeVisible();
  // The family's way in appears once the app is online; the buttons are
  // replaced as it does.
  await expect(welcome.getByTestId("welcome-family")).toBeVisible();

  await welcome.getByTestId("welcome-play").click();
  await expect(welcome).toHaveCount(0);
  await expect(page.getByTestId("game-list")).toBeVisible();

  await page.reload();
  await expect(page.getByTestId("game-list")).toBeVisible();
  await expect(page.getByTestId("welcome")).toHaveCount(0);
  assertNoConsoleErrors(errors);
});

test("with a server, the welcome offers the family's way in beside playing against bots", async ({
  page,
}) => {
  await holdBackAnonymousSignIn(page);
  await page.goto("/");
  await expect(page.getByTestId("welcome")).toBeVisible();
  await expect(page.getByTestId("welcome-family")).toBeVisible();
  await expect(page.getByTestId("welcome-play")).toContainText("Just play");
});

test("without a server, the welcome has one way in, against bots", async ({
  page,
}) => {
  await page.goto("/?offline=1");
  await expect(page.getByTestId("welcome")).toBeVisible();
  await expect(page.getByTestId("welcome-family")).toHaveCount(0);
  await expect(page.getByTestId("welcome-play")).toContainText("Start playing");
});

test("a link to a table opens the table, not the welcome", async ({ page }) => {
  await page.goto("/briscola/no-such-game");
  await expect(page.getByTestId("welcome")).toHaveCount(0);
});

test.describe("device language", () => {
  test.use({ locale: "fi-FI" });

  test("sets the document language on a first visit", async ({ page }) => {
    await page.goto("/?offline=1");
    await expect(page.getByTestId("welcome")).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "fi");
    await expect(page.getByTestId("welcome-play")).toContainText("Aloita");
  });
});

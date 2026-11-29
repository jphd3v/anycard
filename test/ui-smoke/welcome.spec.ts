import { test, expect } from "@playwright/test";
import { assertNoConsoleErrors, trackConsoleMessages } from "./helpers";

// Tests: frontend/src/components/Home/Welcome.tsx

// A new player: nothing in the browser yet.
test.use({ storageState: { cookies: [], origins: [] } });

test("a new player is welcomed once, then Home stays", async ({ page }) => {
  const errors = trackConsoleMessages(page);
  await page.goto("/");
  const welcome = page.getByTestId("welcome");
  await expect(welcome).toBeVisible();

  await welcome.getByTestId("welcome-play").click();
  await expect(welcome).toHaveCount(0);
  await expect(page.getByTestId("game-list")).toBeVisible();

  await page.reload();
  await expect(page.getByTestId("game-list")).toBeVisible();
  await expect(page.getByTestId("welcome")).toHaveCount(0);
  assertNoConsoleErrors(errors);
});

// The test server has sign-in off, as a build without a server has no
// sign-in; check:online sees the family's way in.
for (const [where, path] of [
  ["with sign-in off", "/"],
  ["without a server", "/?offline=1"],
] as const) {
  test(`${where}, the welcome has one way in, against bots`, async ({
    page,
  }) => {
    await page.goto(path);
    await expect(page.getByTestId("welcome")).toBeVisible();
    await expect(page.getByTestId("welcome-family")).toHaveCount(0);
    await expect(page.getByTestId("welcome-play")).toContainText(
      "Start playing"
    );
  });
}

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

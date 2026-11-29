import { test, expect } from "@playwright/test";
import {
  assertNoConsoleErrors,
  DEFAULT_SEED,
  fillWithBots,
  openFamilyTable,
  openGameMenu,
  trackConsoleMessages,
} from "./helpers";

test.describe("UI Smoke Tests - Seed Reset", () => {
  test("Restart hand keeps the same seed", async ({ page }) => {
    const consoleMessages = trackConsoleMessages(page);

    await openFamilyTable(page, { seed: DEFAULT_SEED });
    await fillWithBots(page);

    const seedButton = page.getByTestId("menu-value:Seed");
    await openGameMenu(page);
    await page.getByText("Advanced options", { exact: true }).click();
    const seedBefore = (await seedButton.textContent())?.trim() ?? "";
    expect(seedBefore.toLowerCase()).toEqual(DEFAULT_SEED.toLowerCase());

    await page
      .getByRole("button", { name: "Play this hand again", exact: true })
      .click();
    const dialog = page.getByRole("dialog", {
      name: /Play this hand again\?/i,
    });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: /Play it again/i }).click();
    await expect(dialog).toHaveCount(0);

    // Confirming closes the menu; the new deal must settle before it reopens.
    await openGameMenu(page);
    await page.getByText("Advanced options", { exact: true }).click();
    expect((await seedButton.textContent())?.trim()).toBe(seedBefore);

    assertNoConsoleErrors(consoleMessages);
  });
});

import fs from "node:fs";
import { test, expect } from "@playwright/test";
import {
  assertNoConsoleErrors,
  fillWithBots,
  openFamilyTable,
  trackConsoleMessages,
} from "./helpers";

const games = fs
  .readdirSync("rules", { withFileTypes: true })
  // A game is a folder with a meta.json; tools may leave other folders here.
  .filter(
    (entry) =>
      entry.isDirectory() && fs.existsSync(`rules/${entry.name}/meta.json`)
  )
  .map((entry) => entry.name)
  .sort();

for (const rulesId of games) {
  test(`${rulesId}: open a table, fill it with bots and render it`, async ({
    page,
  }) => {
    const errors = trackConsoleMessages(page);
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await openFamilyTable(page, { rulesId, seed: `UI-${rulesId}-1` });
    await fillWithBots(page);
    await expect(page.locator(".game-layout").first()).toBeVisible();
    assertNoConsoleErrors(errors);
    expect(pageErrors).toEqual([]);
  });
}

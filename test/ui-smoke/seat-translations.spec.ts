import { test, expect } from "@playwright/test";
import { openSavedGame, playedGame } from "./savedTable";
import { waitForSettledTable } from "./helpers";

for (const [lang, player, north] of [
  ["fi", "Pelaaja 2", "Pohjoinen"],
  ["es", "Jugador 2", "Norte"],
  ["it", "Giocatore 2", "Nord"],
] as const) {
  test(`${lang}: numbered and compass seats are localized`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(
      (language) => localStorage.setItem("language", JSON.stringify(language)),
      lang
    );
    await openSavedGame(page, await playedGame("cribbage", 1));
    await waitForSettledTable(page);
    await expect(
      page.locator('[data-testid="seat-pod"][data-seat-id="P2"]')
    ).toContainText(player);
    await openSavedGame(page, await playedGame("pinnacola", 1));
    await waitForSettledTable(page);
    await expect(
      page.locator('[data-testid="seat-pod"][data-seat-id="N"]')
    ).toContainText(north);
  });
}

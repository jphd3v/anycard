import { test, expect } from "@playwright/test";
import { chooseCard, waitForSettledTable } from "./helpers";
import { openSavedGame, playedGame } from "./savedTable";

declare global {
  interface Window {
    statusTrace: string[];
  }
}

test("status follows a Briscola turn", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() =>
    localStorage.setItem("move-type", JSON.stringify("click"))
  );
  await openSavedGame(
    page,
    await playedGame("briscola", 1, "STATUS-STABILITY")
  );
  await waitForSettledTable(page);
  await page.evaluate(() => {
    const messages: string[] = [];
    Object.assign(window, { statusTrace: messages });
    const sample = () => {
      const text =
        document.querySelector(".turn-prompt")?.textContent?.trim() ?? "";
      if (text && messages.at(-1) !== text) messages.push(text);
    };
    new MutationObserver(sample).observe(
      document.querySelector('[data-testid="turn-bar"]')!,
      { subtree: true, childList: true, characterData: true }
    );
    sample();
  });
  const card = page
    .getByTestId("pile:P1-hand")
    .locator('[data-testid^="card:"].cursor-pointer')
    .first();
  await chooseCard(card);
  await page.getByTestId("pile:trick").click();
  const prompt = page.locator(".turn-prompt");
  await expect(prompt).toContainText("Player 2 is playing");
  const dots = prompt.locator(".turn-waiting-dots");
  await expect(dots).toHaveAttribute("aria-hidden", "true");
  await expect(dots.locator("span")).toHaveCount(3);
  await expect(dots.locator("span").first()).toHaveCSS(
    "animation-name",
    "turn-wait-dot"
  );
  await expect
    .poll(() => page.evaluate(() => window.statusTrace.length))
    .toBeGreaterThan(1);
  await waitForSettledTable(page);
  const trace = await page.evaluate(() => window.statusTrace);
  expect(trace).toEqual([
    "Your turn: play a card to Trick",
    "Player 2 is playing",
    "Your turn: play a card to Trick",
  ]);
  await expect(page.locator(".turn-waiting-dots")).toHaveCount(0);
});

test("waiting dots stay still with reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() =>
    localStorage.setItem("move-type", JSON.stringify("click"))
  );
  await openSavedGame(
    page,
    await playedGame("briscola", 1, "STATUS-STABILITY")
  );
  await waitForSettledTable(page);
  await chooseCard(
    page
      .getByTestId("pile:P1-hand")
      .locator('[data-testid^="card:"].cursor-pointer')
      .first()
  );
  await page.getByTestId("pile:trick").click();
  const dots = page.locator(".turn-waiting-dots");
  await expect(dots).toBeVisible();
  await expect(dots.locator("span").first()).toHaveCSS(
    "animation-name",
    "none"
  );
});

for (const rulesId of ["cribbage"]) {
  test(`${rulesId} status trace`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() =>
      localStorage.setItem("move-type", JSON.stringify("click"))
    );
    await openSavedGame(
      page,
      await playedGame(rulesId, 11, `STATUS-${rulesId}-3`)
    );
    await waitForSettledTable(page);
    await page.evaluate(() => {
      const trace: string[] = [];
      Object.assign(window, { statusTrace: trace });
      const sample = () => {
        const text =
          document.querySelector(".turn-prompt")?.textContent?.trim() ?? "";
        if (text && trace.at(-1) !== text) trace.push(text);
      };
      new MutationObserver(sample).observe(
        document.querySelector('[data-testid="turn-bar"]')!,
        { subtree: true, childList: true, characterData: true }
      );
      sample();
    });
    const card = page
      .getByTestId("pile:P1-hand")
      .locator('[data-testid^="card:"].cursor-pointer')
      .first();
    await chooseCard(card);
    const target = page.locator('[data-droptarget="true"]:visible').first();
    await target.click();
    await waitForSettledTable(page);
    const trace = await page.evaluate(() => window.statusTrace);
    expect(trace).toEqual([
      "Your turn: play a card to Play",
      "Player 2 is playing",
      "Your turn: press Ready to count the hands",
    ]);
  });
}

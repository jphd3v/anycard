import { test, expect, type Page } from "@playwright/test";
import { waitForSettledTable, playWithBots } from "./helpers";

// Tests: frontend/src/components/Pile.tsx, frontend/src/hooks/useCardSizing.ts

test.use({ reducedMotion: "reduce" });

const box = (page: Page, testId: string) =>
  page.getByTestId(testId).boundingBox();

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
]) {
  test(`a hand lines up with its neighbours and is at most 1.25 times the table's cards at ${viewport.width}x${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.goto("/?offline=1");
    await page.getByTestId("game-tile:briscola").click();
    await playWithBots(page);
    await waitForSettledTable(page);

    // Card sizes keep settling for a moment after the deal.
    await expect
      .poll(
        async () => {
          const hand = await box(page, "pile:P1-hand");
          const won = await box(page, "pile:P1-won");
          const trump = await box(page, "pile:briscola");
          if (!hand || !won || !trump) return "missing";
          if (Math.abs(hand.y - won.y) >= 1) return "misaligned";
          if (hand.height > trump.height * 1.25 + 1) return "too large";
          if (Math.abs(won.height - hand.height) >= 1) return "sizes differ";
          return "ok";
        },
        { timeout: 5000 }
      )
      .toBe("ok");
  });
}

test("your seat is at the bottom of the table, whatever was stored", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  // A stored choice to keep the table as the game draws it is not read.
  await page.addInitScript(() =>
    localStorage.setItem("auto-rotate-seat", "false")
  );
  await page.goto("/?offline=1");
  await page.getByTestId("game-tile:bridge").click();
  await playWithBots(page);
  await waitForSettledTable(page);
  const mine = await page.locator(".seat-pod.is-mine").boundingBox();
  expect(mine!.y, "your pod is in the lower half").toBeGreaterThan(450);
});

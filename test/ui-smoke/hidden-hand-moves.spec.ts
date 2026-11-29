import { test, expect } from "@playwright/test";
import {
  assertNoConsoleErrors,
  chooseCard,
  trackConsoleMessages,
  waitForSettledTable,
  playWithBots,
} from "./helpers";

// Tests: frontend/src/components/RoleTable.tsx

declare global {
  interface Window {
    /** Cards whose view transition started from a captured image. */
    __starts?: Set<string>;
    /** Cards whose view transition ended on a captured image. */
    __arrivals?: Set<string>;
  }
}

test.use({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
});

test("on a phone, a card played from an opponent's unseen hand travels from their seat", async ({
  page,
}) => {
  const consoleMessages = trackConsoleMessages(page);
  await page.addInitScript(() => {
    window.localStorage.setItem("move-type", JSON.stringify("click"));
    // Every card image a view transition starts from, as the cards move.
    const starts = new Set<string>();
    window.__starts = starts;
    const watch = () => {
      for (const animation of document.documentElement.getAnimations({
        subtree: true,
      })) {
        const pseudo = (animation.effect as KeyframeEffect | null)
          ?.pseudoElement;
        const match = pseudo?.match(/^::view-transition-old\(card-(\d+)\)$/);
        if (match) starts.add(match[1]!);
      }
      requestAnimationFrame(watch);
    };
    requestAnimationFrame(watch);
  });
  await page.goto("/?offline=1");
  await page.getByTestId("game-tile:briscola").click();
  await playWithBots(page);

  const playable = page
    .getByTestId("pile:P1-hand")
    .locator('[data-testid^="card:"].cursor-pointer');
  await expect(playable.first()).toBeVisible({ timeout: 30000 });
  const opponentCards = await page
    .getByTestId("pile:P2-hand")
    .locator('[data-testid^="card:"]')
    .evaluateAll((cards) =>
      cards.map((card) => card.getAttribute("data-testid")!.split(":").pop()!)
    );
  expect(opponentCards).toHaveLength(3);

  await waitForSettledTable(page);
  await chooseCard(playable.first());
  await page.getByTestId("pile:trick").click();

  // The bot answers from its hand: one of its cards starts from where the
  // hand is, instead of fading in on the table.
  await expect
    .poll(
      () =>
        page.evaluate(
          (ids) => ids.some((id) => window.__starts?.has(id)),
          opponentCards
        ),
      { timeout: 30000 }
    )
    .toBe(true);
  assertNoConsoleErrors(consoleMessages);
});

test("on a phone, a collected trick travels to the winner's seat instead of fading", async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.localStorage.setItem("move-type", JSON.stringify("click"));
    const old = new Set<string>();
    const arrived = new Set<string>();
    window.__starts = old;
    window.__arrivals = arrived;
    const watch = () => {
      for (const animation of document.documentElement.getAnimations({
        subtree: true,
      })) {
        const pseudo = (animation.effect as KeyframeEffect | null)
          ?.pseudoElement;
        const match = pseudo?.match(
          /^::view-transition-(old|new)\(card-(\d+)\)$/
        );
        if (match) (match[1] === "old" ? old : arrived).add(match[2]!);
      }
      requestAnimationFrame(watch);
    };
    requestAnimationFrame(watch);
  });
  await page.goto("/?offline=1");
  await page.getByTestId("game-tile:briscola").click();
  await playWithBots(page);

  const playable = page
    .getByTestId("pile:P1-hand")
    .locator('[data-testid^="card:"].cursor-pointer');
  await expect(playable.first()).toBeVisible({ timeout: 30000 });
  await waitForSettledTable(page);
  await chooseCard(playable.first());
  await page.getByTestId("pile:trick").click();

  const won = page.locator(
    '[data-testid="pile:P1-won"], [data-testid="pile:P2-won"]'
  );
  await expect(won.locator('[data-testid^="card:"]')).toHaveCount(2, {
    timeout: 30000,
  });
  const ids = await won
    .locator('[data-testid^="card:"]')
    .evaluateAll((cards) =>
      cards.map((card) => card.getAttribute("data-testid")!.split(":").pop()!)
    );
  const captured = await page.evaluate(
    (cardIds) =>
      cardIds.map(
        (id) => !!window.__starts?.has(id) && !!window.__arrivals?.has(id)
      ),
    ids
  );
  expect(captured).toEqual([true, true]);
});

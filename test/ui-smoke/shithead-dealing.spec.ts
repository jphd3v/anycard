import { test, expect } from "@playwright/test";
import { playWithBots } from "./helpers";

declare global {
  interface Window {
    dealtPositions: Record<string, Record<number, number>>;
  }
}

for (const size of [
  { name: "phone", width: 390, height: 844, mobile: true },
  { name: "laptop", width: 1440, height: 900, mobile: false },
]) {
  test.describe(size.name, () => {
    test.use({
      viewport: { width: size.width, height: size.height },
      isMobile: size.mobile,
      hasTouch: size.mobile,
    });

    test(`the face-down places stay put while they are dealt on ${size.name}`, async ({
      page,
    }) => {
      await page.addInitScript(() => {
        const positions: Record<string, Record<number, number>> = {};
        for (const seat of ["P1", "P2", "P3"]) positions[seat] = {};
        window.dealtPositions = positions;
        const sample = () => {
          for (const seat of ["P1", "P2", "P3"]) {
            const pile = document.querySelector(
              `[data-testid="pile:${seat}-down"]`
            );
            const cards = pile?.querySelectorAll('[data-testid^="card:"]');
            if (cards && cards.length >= 1 && cards.length <= 3) {
              const rect = cards[0].getBoundingClientRect();
              const left = rect.left;
              const seen = positions[seat];
              seen[cards.length] = left;
              if (cards.length === 3) {
                seen[4] = Math.min(seen[4] ?? left, left);
                seen[5] = Math.max(seen[5] ?? left, left);
              }
            }
          }
          requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
      });
      await page.goto("/?offline=1");
      await page.getByTestId("game-tile:shithead").click();
      await playWithBots(page);
      await page.waitForFunction(
        () => {
          const positions = window.dealtPositions;
          return (
            positions &&
            ["P1", "P2", "P3"].every((seat) =>
              [1, 2, 3].every((count) => positions[seat]?.[count] !== undefined)
            )
          );
        },
        undefined,
        { timeout: 60000 }
      );
      await page.waitForFunction(
        () =>
          (document
            .querySelector('[data-testid="pile:P1-up"]')
            ?.querySelectorAll('[data-testid^="card:"]').length ?? 0) === 3 &&
          (document
            .querySelector('[data-testid="pile:P1-hand"]')
            ?.querySelectorAll('[data-testid^="card:"]').length ?? 0) > 0
      );
      const positions = await page.evaluate(() => window.dealtPositions);
      for (const seat of ["P1", "P2", "P3"]) {
        const seen = positions[seat];
        expect(Math.abs(seen[1] - seen[3]), seat).toBeLessThanOrEqual(2);
        expect(Math.abs(seen[2] - seen[3]), seat).toBeLessThanOrEqual(2);
        expect(Math.abs(seen[4] - seen[5]), seat).toBeLessThanOrEqual(2);
      }
    });
  });
}

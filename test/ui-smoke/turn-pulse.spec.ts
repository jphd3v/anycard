import { test, expect } from "@playwright/test";
import { waitForSettledTable } from "./helpers";
import { openSavedGame, playedGame } from "./savedTable";

// Tests: frontend/src/index.css (.seat-pod.is-turn ripple)

test.use({ reducedMotion: "no-preference" });

test("the turn ripple waits for the table to settle, then a moment more", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await openSavedGame(page, await playedGame("gin-rummy", 10), "game-table");
  await waitForSettledTable(page);
  const ripple = (settled: string) =>
    page.evaluate((settled) => {
      const table = document.querySelector('[data-testid="game-table"]')!;
      table.setAttribute("data-table-settled", settled);
      const style = getComputedStyle(
        document.querySelector(".seat-pod.is-turn .seat-pod-avatar")!,
        "::after"
      );
      return { name: style.animationName, delay: style.animationDelay };
    }, settled);
  // Your turn is marked at once; the pill does not wait.
  await expect(page.locator(".seat-pod.is-turn")).toHaveCount(1);
  expect((await ripple("false")).name).toBe("none");
  const settled = await ripple("true");
  expect(settled.name).toBe("turn-ripple");
  expect(parseFloat(settled.delay)).toBeGreaterThanOrEqual(1);
});

import { test, expect, type Locator } from "@playwright/test";
import { waitForSettledTable } from "./helpers";
import { openSavedGame, playedGame } from "./savedTable";

// Tests: frontend/src/index.css (table layers)

test.use({ reducedMotion: "reduce" });

/** Labels found on top of `card`'s upper edge, where a lifted card rises. */
async function coveringLabels(card: Locator): Promise<string[]> {
  return card.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const found = new Set<string>();
    for (const fx of [0.15, 0.5, 0.85]) {
      for (const fy of [0.04, 0.12]) {
        const top = document.elementFromPoint(
          box.left + box.width * fx,
          box.top + box.height * fy
        );
        if (!top || el.contains(top)) continue;
        // A fan's cards overlap one another on purpose.
        if (top.closest('[data-testid^="card:"]')) continue;
        found.add(top.closest("[class]")?.className.toString() ?? "");
      }
    }
    return [...found];
  });
}

test("a picked card in your hand rises above your seat pod", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await openSavedGame(page, await playedGame("canasta", 30), "game-table");
  await waitForSettledTable(page);
  const cards = page.locator('[data-my-hand] [data-testid^="card:"]');
  const count = await cards.count();
  expect(count).toBeGreaterThan(1);
  for (let i = 0; i < count; i++) {
    const card = cards.nth(i);
    await card.click({ position: { x: 6, y: 6 }, force: true });
    await expect(card).toHaveAttribute("data-selected", "true");
    expect(await coveringLabels(card)).toEqual([]);
    // A lifted card covers its neighbour's corner, so put it back first.
    await card.click({ position: { x: 6, y: 6 }, force: true });
    await expect(card).not.toHaveAttribute("data-selected", "true");
  }
});

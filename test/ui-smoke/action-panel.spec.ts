import { test, expect } from "@playwright/test";
import { playWithBots, waitForSettledTable } from "./helpers";
import { openSavedGame, playedGame } from "./savedTable";

// Tests: frontend/src/components/GameShell.tsx

test.use({ reducedMotion: "reduce" });

for (const viewport of [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
  { width: 1440, height: 900 },
]) {
  test(`action choices are centered at ${viewport.width}x${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.goto("/?offline=1");
    await page.getByTestId("game-tile:bridge").click();
    await playWithBots(page);
    const panel = page.locator(
      '.action-panel-slot[data-open="true"] .header-protrude'
    );
    await expect(panel).toBeVisible({ timeout: 30000 });
    const padding = await panel.locator(".actions-grid").evaluate((grid) => {
      const outer = grid.getBoundingClientRect();
      const buttons = [...grid.querySelectorAll("button")].map((button) =>
        button.getBoundingClientRect()
      );
      return {
        top: Math.min(...buttons.map((rect) => rect.top)) - outer.top,
        bottom: outer.bottom - Math.max(...buttons.map((rect) => rect.bottom)),
      };
    });
    expect(Math.abs(padding.top - padding.bottom)).toBeLessThan(8);
    await expect(page.getByTestId("bar-actions-more")).toBeHidden();
    const table = await page.getByTestId("game-table").boundingBox();
    const bounds = await panel.boundingBox();
    expect(table).not.toBeNull();
    expect(bounds).not.toBeNull();
    expect(
      Math.abs(bounds!.x + bounds!.width / 2 - (table!.x + table!.width / 2))
    ).toBeLessThan(2);
  });
}

test("action choices stay compact after earlier choices are dimmed", async ({
  page,
}) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto("/?offline=1");
  await page.getByTestId("game-tile:bridge").click();
  await playWithBots(page);
  await page.getByTestId("action:1NT").click({ timeout: 30000 });
  const panel = page.locator(
    '.action-panel-slot[data-open="true"] .header-protrude'
  );
  await expect(page.getByTestId("action:2S")).toBeVisible({ timeout: 30000 });
  await expect(page.getByTestId("action:1NT")).toBeDisabled();
  const spacing = await panel.locator(".actions-grid").evaluate((grid) => {
    const outer = grid.getBoundingClientRect();
    const buttons = [...grid.querySelectorAll("button")].map((button) =>
      button.getBoundingClientRect()
    );
    return {
      top: Math.min(...buttons.map((rect) => rect.top)) - outer.top,
      bottom: outer.bottom - Math.max(...buttons.map((rect) => rect.bottom)),
    };
  });
  expect(Math.abs(spacing.top - spacing.bottom)).toBeLessThan(2);
});

for (const viewport of [
  { width: 1280, height: 720 },
  { width: 1440, height: 900 },
]) {
  test(`the bidding box keeps off every hand at ${viewport.width}x${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.goto("/?offline=1");
    await page.getByTestId("game-tile:bridge").click();
    await playWithBots(page);
    const panel = page.locator(
      '.action-panel-slot[data-open="true"] .header-protrude'
    );
    await expect(panel).toBeVisible({ timeout: 30000 });
    const { cards, overlapped } = await panel.evaluate((box) => {
      const outer = box.getBoundingClientRect();
      const all = [...document.querySelectorAll("[data-testid$='-hand'] img")];
      return {
        cards: all.length,
        overlapped: all
          .filter((card) => {
            const rect = card.getBoundingClientRect();
            return (
              rect.right > outer.left &&
              rect.left < outer.right &&
              rect.bottom > outer.top &&
              rect.top < outer.bottom
            );
          })
          .map((card) =>
            card.closest("[data-testid]")?.getAttribute("data-testid")
          ),
      };
    });
    expect(cards).toBeGreaterThan(40);
    expect(overlapped).toEqual([]);
  });
}

for (const viewport of [
  { width: 1366, height: 768 },
  { width: 820, height: 1180 },
]) {
  test(`a full row of bids leaves the middle, seats and hand in view at ${viewport.width}x${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await openSavedGame(page, await playedGame("joker", 80), "game-table");
    await waitForSettledTable(page);
    const panel = page.locator(
      '.action-panel-slot[data-open="true"] .header-protrude'
    );
    await expect(panel).toBeVisible();
    // The panel is placed from measurements after it opens.
    await expect
      .poll(() =>
        panel.evaluate((box) => {
          const outer = box.getBoundingClientRect();
          return [
            ...document.querySelectorAll(
              '[data-middle] [data-testid^="pile:"], .seat-pod, [data-own-hand] [data-testid^="card:"]'
            ),
          ]
            .filter((el) => {
              const rect = el.getBoundingClientRect();
              return (
                rect.right > outer.left + 1 &&
                rect.left < outer.right - 1 &&
                rect.bottom > outer.top + 1 &&
                rect.top < outer.bottom - 1
              );
            })
            .map(
              (el) =>
                el.getAttribute("data-testid") ?? el.getAttribute("aria-label")
            );
        })
      )
      .toEqual([]);
  });
}

// An empty place in the middle may lie under the open box; taller than the
// box, its outline would show at the box's edges.
for (const viewport of [
  { width: 1920, height: 1080 },
  { width: 844, height: 390 },
]) {
  test(`no empty place shows around the bidding box at ${viewport.width}x${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await openSavedGame(page, await playedGame("bridge", 2), "game-table");
    await waitForSettledTable(page);
    const panel = page.locator(
      '.action-panel-slot[data-open="true"] .header-protrude'
    );
    await expect(panel).toBeVisible();
    const box = (await panel.boundingBox())!;
    const peeking = await page.evaluate(
      (box) =>
        [...document.querySelectorAll(".pile-empty-placeholder")]
          .filter((el) => getComputedStyle(el).visibility !== "hidden")
          .map((el) => el.getBoundingClientRect())
          .filter(
            (r) =>
              r.right > box.x &&
              r.left < box.x + box.width &&
              r.bottom > box.y &&
              r.top < box.y + box.height
          ).length,
      box
    );
    expect(peeking).toBe(0);
  });
}

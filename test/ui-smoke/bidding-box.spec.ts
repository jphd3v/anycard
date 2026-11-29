import { test, expect } from "@playwright/test";
import { waitForSettledTable, playWithBots } from "./helpers";
import { openSavedGame, playedGame } from "./savedTable";

// Tests: frontend/src/index.css (the action panel on the phone table)

test.use({
  viewport: { width: 360, height: 780 },
  isMobile: true,
  hasTouch: true,
  reducedMotion: "reduce",
});

test("the bidding box is open on your turn, whichever way the phone is held", async ({
  page,
}) => {
  await openSavedGame(page, await playedGame("bridge", 1));
  await waitForSettledTable(page);
  const box = page.locator(
    ".action-panel-slot[data-open='true'] .header-protrude"
  );
  await expect(box).toBeVisible();
  const initial = await box.boundingBox();
  const initialButton = await box.getByTestId("action:pass").boundingBox();
  for (const size of [
    { width: 360, height: 780 },
    { width: 780, height: 360 },
    { width: 360, height: 780 },
  ]) {
    await page.setViewportSize(size);
    await expect(box).toBeVisible();
    await expect(page.getByTestId("bar-actions-more")).toHaveCount(0);
  }
  await expect(async () => {
    const panel = await box.boundingBox();
    const button = await box.getByTestId("action:pass").boundingBox();
    expect(panel!.width).toBeCloseTo(initial!.width, 0);
    expect(button!.width).toBeCloseTo(initialButton!.width, 0);
  }).toPass({ timeout: 5000 });
  await box.getByTestId("action:pass").click();
  await expect(box, "stays open, dimmed, while others bid").toBeVisible();
  await expect(box.getByTestId("action:pass")).toBeDisabled();
});

for (const rulesId of ["skruuvi", "bridge"]) {
  test(`${rulesId}'s bidding box fits between the side seats of a narrow phone`, async ({
    page,
  }) => {
    await openSavedGame(page, await playedGame(rulesId, 1));
    await waitForSettledTable(page);
    const box = page.locator(
      ".action-panel-slot[data-open='true'] .header-protrude"
    );
    await expect(box).toBeVisible();
    const [panel, middle] = await Promise.all([
      box.boundingBox(),
      page.locator(".role-table-middle").boundingBox(),
    ]);
    expect(panel!.x).toBeGreaterThanOrEqual(middle!.x - 1);
    expect(panel!.x + panel!.width).toBeLessThanOrEqual(
      middle!.x + middle!.width + 1
    );
    // Every button shows its whole label.
    const cut = await box
      .locator("button")
      .evaluateAll((buttons) =>
        buttons
          .filter((button) => button.scrollWidth > button.clientWidth + 1)
          .map((button) => button.textContent)
      );
    expect(cut).toEqual([]);
  });
}

test("the bidding box opens with the deal, the phase told by the status line", async ({
  page,
}) => {
  await page.goto("/?offline=1");
  await page.getByTestId("game-tile:skruuvi").click();
  await playWithBots(page);
  const box = page.locator(".action-panel-slot[data-open='true']");
  await expect(box).toBeVisible({ timeout: 30000 });
  await expect(page.locator(".table-callout")).toHaveCount(0);
  await expect(page.getByText(/Your turn: place your bid/)).toBeVisible();
});

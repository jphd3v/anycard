import { test, expect } from "@playwright/test";
import { chooseCard, waitForSettledTable, playWithBots } from "./helpers";

// Tests: frontend/src/components/Card.tsx

test("a dealt card is found and played by its accessible name", async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.localStorage.setItem("move-type", JSON.stringify("click"));
  });
  await page.goto("/?offline=1");
  await page.getByTestId("game-tile:briscola").click();
  await playWithBots(page);
  await waitForSettledTable(page);

  const hand = page.getByTestId("pile:P1-hand");
  // Only cards the seat can play now are clickable.
  const playable = hand
    .getByRole("button")
    .filter({ has: page.locator(".cursor-pointer") });
  await expect(playable.first()).toBeVisible({ timeout: 30000 });
  await expect(
    hand.getByRole("button", { name: "Face-down card" })
  ).toHaveCount(0, { timeout: 30000 });
  const name = await playable.first().getAttribute("aria-label");
  expect(name).toMatch(/\S/);
  expect(name).not.toBe("Face-down card");

  // One button carries the name, not the card's two images as well.
  const card = page.getByRole("button", { name: name!, exact: true });
  await expect(card).toHaveCount(1);
  await expect(hand.getByRole("img", { name: "Face-down card" })).toHaveCount(
    0
  );

  await chooseCard(card.locator('[data-testid^="card:"]'));
  await expect(hand.locator('[data-selected="true"]')).toHaveCount(1);
  await page.getByTestId("pile:trick").click();
  await expect(
    page
      .getByTestId("pile:trick")
      .getByRole("img", { name: name!, exact: true })
  ).toHaveCount(1, { timeout: 30000 });
});

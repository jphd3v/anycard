import { test, expect, type Page } from "@playwright/test";
import { openSavedGame, playedGame } from "./savedTable";
import { waitForSettledTable } from "./helpers";

async function checkBidding(page: Page) {
  await openSavedGame(page, await playedGame("bridge", 10), "game-table");
  await waitForSettledTable(page);
  await expect(page.getByTestId("seat-pod")).toHaveCount(4);
  await expect(page.getByTestId("seat-calls")).toHaveCount(4);
  const clipped = await page.getByTestId("seat-pod").evaluateAll((pods) =>
    pods.flatMap((pod) => {
      const items = [
        pod,
        ...pod.querySelectorAll('[data-testid="seat-calls"]'),
      ];
      return items.flatMap((item) => {
        const box = item.getBoundingClientRect();
        const errors: string[] = [];
        for (
          let parent = item.parentElement;
          parent;
          parent = parent.parentElement
        ) {
          const style = getComputedStyle(parent);
          const bounds = parent.getBoundingClientRect();
          if (
            (/(hidden|clip|auto|scroll)/.test(style.overflowX) &&
              (box.left < bounds.left - 1 || box.right > bounds.right + 1)) ||
            (/(hidden|clip|auto|scroll)/.test(style.overflowY) &&
              (box.top < bounds.top - 1 || box.bottom > bounds.bottom + 1))
          ) {
            errors.push(
              `${pod.getAttribute("data-seat-id")}: ${item.className} clipped by ${parent.className}`
            );
          }
        }
        if (
          box.left < 0 ||
          box.top < 0 ||
          box.right > innerWidth ||
          box.bottom > innerHeight
        )
          errors.push(`${pod.getAttribute("data-seat-id")}: outside viewport`);
        return errors;
      });
    })
  );
  expect(clipped).toEqual([]);
  const panel = page.locator(".actions-grid").first();
  await expect(panel).toBeVisible();
  const overlap = await page.getByTestId("seat-pod").evaluateAll((pods) => {
    const panel = document
      .querySelector(".actions-grid")!
      .getBoundingClientRect();
    return pods
      .filter((pod) => {
        const r = pod.getBoundingClientRect();
        return (
          r.left < panel.right &&
          r.right > panel.left &&
          r.top < panel.bottom &&
          r.bottom > panel.top
        );
      })
      .map((pod) => pod.getAttribute("data-seat-id"));
  });
  expect(overlap, "bidding panel does not cover a badge").toEqual([]);
}

for (const size of [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1006, height: 689 },
  { width: 1440, height: 900 },
]) {
  test(`Bridge bidding badges fit at ${size.width} by ${size.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await checkBidding(page);
  });
}

test.describe("touch in Finnish", () => {
  test.use({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 1006, height: 689 },
  });
  test("Bridge bidding badges fit on a scaled touch viewport", async ({
    page,
  }) => {
    await page.addInitScript(() =>
      localStorage.setItem("language", JSON.stringify("fi"))
    );
    await checkBidding(page);
    await expect(page.getByText("Etelä", { exact: true })).toBeVisible();
  });
});

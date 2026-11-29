import { test, expect } from "@playwright/test";
import { openSavedGame, playedGame } from "./savedTable";
import { waitForSettledTable } from "./helpers";

test("boxed opponent names and counts stay whole on a narrow phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await openSavedGame(page, await playedGame("shithead", 20));
  await waitForSettledTable(page);
  const cut = await page
    .locator(".role-table-others .is-boxed .seat-pod-text")
    .evaluateAll((items) =>
      items.flatMap((item) =>
        [...item.children]
          .filter(
            (child) =>
              child.scrollWidth > child.clientWidth + 1 ||
              child.scrollHeight > child.clientHeight + 1
          )
          .map((child) => child.textContent)
      )
    );
  expect(cut).toEqual([]);
});

test("Golf's player cards use their desktop grid without repeated labels", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openSavedGame(page, await playedGame("golf", 3), "game-table");
  await waitForSettledTable(page);
  for (const seat of ["P1", "P2"]) {
    for (const place of ["far-left", "far-right", "near-left", "near-right"]) {
      await expect(page.getByTestId(`pile-name:${seat}-${place}`)).toHaveCount(
        0
      );
    }
  }
  // The table is sized from measurements just after it settles, so the
  // layout is measured until it holds.
  const layout = () =>
    page.evaluate(() => {
      const rect = (selector: string) =>
        document.querySelector(selector)?.getBoundingClientRect();
      const card = rect('[data-testid="pile:P1-far-left"]');
      const stock = rect('[data-testid="pile:deck"]');
      const overlaps: string[] = [];
      for (const zone of document.querySelectorAll(
        '[data-zone="p1-hand"], [data-zone="p2-hand"]'
      )) {
        const pod = zone
          .querySelector('[data-testid="seat-pod"]')
          ?.getBoundingClientRect();
        if (!pod) {
          overlaps.push("no seat pod");
          continue;
        }
        for (const item of zone.querySelectorAll(
          '[data-testid^="pile:"] [data-testid^="card:"]'
        )) {
          const box = item.getBoundingClientRect();
          const apart =
            pod.left >= box.right ||
            pod.right <= box.left ||
            pod.top >= box.bottom ||
            pod.bottom <= box.top;
          if (!apart) overlaps.push(item.getAttribute("data-testid")!);
        }
      }
      return {
        cardTallerThanStock:
          !!card && !!stock && card.height > stock.height * 1.25,
        overlaps,
      };
    });
  await expect
    .poll(layout, { timeout: 10000 })
    .toEqual({ cardTallerThanStock: true, overlaps: [] });
});

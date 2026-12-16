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

// The first deal's auction, and a later one whose side seats are wide with
// points and several calls each.
const auctions = [
  { rulesId: "skruuvi", moves: 1, deal: "the first deal" },
  { rulesId: "skruuvi", moves: 176, deal: "a later deal" },
  { rulesId: "bridge", moves: 1, deal: "the first deal" },
  { rulesId: "bridge", moves: 136, deal: "a later deal" },
];

for (const [deal, moves, partner] of [
  [9, 869, "E"],
  [17, 1737, "W"],
] as const) {
  test(`Skruuvi deal ${deal} keeps the partner opposite and the bids clear of the seats`, async ({
    page,
  }) => {
    await openSavedGame(page, await playedGame("skruuvi", moves));
    for (const [width, height] of [
      [320, 568],
      [844, 390],
      [1366, 768],
    ]) {
      await page.setViewportSize({ width, height });
      await waitForSettledTable(page);
      const partnerPod = page.locator(`.seat-pod[data-seat-id="${partner}"]`);
      const panel = page.locator(".action-panel-slot .header-protrude");
      await expect(panel).toBeVisible();
      const top = (await partnerPod.boundingBox())!;
      const bids = (await panel.boundingBox())!;
      expect(top.y + top.height).toBeLessThanOrEqual(bids.y);
      expect(Math.abs(top.x + top.width / 2 - width / 2)).toBeLessThan(2);
      const clipped = await page
        .locator(".seat-pod-status")
        .evaluateAll((labels) =>
          labels
            .filter((el) => el.scrollWidth > el.clientWidth + 1)
            .map((el) => el.textContent)
        );
      expect(clipped).toEqual([]);
      if (!(await page.getByTestId("role-table").isVisible())) continue;
      const middle = (await page.locator(".role-table-middle").boundingBox())!;
      expect(bids.x).toBeGreaterThanOrEqual(middle.x - 1);
      expect(bids.x + bids.width).toBeLessThanOrEqual(
        middle.x + middle.width + 1
      );
      const stock = (await page.getByTestId("pile:deck").boundingBox())!;
      expect(stock.y + stock.height).toBeLessThanOrEqual(bids.y);
      const label = page.getByTestId("pile-name:deck");
      if (await label.isVisible()) {
        expect((await label.boundingBox())!.y).toBeGreaterThanOrEqual(
          top.y + top.height
        );
      }
      await expect(page.getByTestId("action:pass")).toBeInViewport({
        ratio: 0.99,
      });
    }
  });
}

for (const size of [
  { width: 360, height: 780 },
  { width: 375, height: 667 },
  { width: 390, height: 844 },
  { width: 412, height: 915 },
  { width: 844, height: 390 },
  { width: 1366, height: 768 },
]) {
  const phone = size.height < 520 || size.width < 700;
  test.describe(`at ${size.width}x${size.height}`, () => {
    test.use({
      viewport: size,
      isMobile: phone,
      hasTouch: phone,
    });
    for (const { rulesId, moves, deal } of auctions) {
      test(`${rulesId}'s bidding box in ${deal} shows every label whole`, async ({
        page,
      }) => {
        await openSavedGame(
          page,
          await playedGame(rulesId, moves),
          phone ? "role-table" : "game-table"
        );
        await waitForSettledTable(page);
        const box = page.locator(
          ".action-panel-slot[data-open='true'] .header-protrude"
        );
        await expect(box).toBeVisible();
        await expect(box.locator("button").first()).toBeVisible();
        if (size.width < size.height) {
          const [panel, middle] = await Promise.all([
            box.boundingBox(),
            page.locator(".role-table-middle").boundingBox(),
          ]);
          expect(panel!.x, "between the side seats").toBeGreaterThanOrEqual(
            middle!.x - 1
          );
          expect(panel!.x + panel!.width).toBeLessThanOrEqual(
            middle!.x + middle!.width + 1
          );
        }
        const faults = await box.evaluate((root) => {
          const textBox = (el: Element) => {
            const range = document.createRange();
            range.selectNodeContents(el);
            return range.getBoundingClientRect();
          };
          const outside = (inner: DOMRect, outer: DOMRect) =>
            inner.left < outer.left - 0.5 || inner.right > outer.right + 0.5;
          const found: string[] = [];
          for (const button of root.querySelectorAll("button")) {
            if (
              button.scrollWidth > button.clientWidth + 1 ||
              outside(textBox(button), button.getBoundingClientRect())
            ) {
              found.push(`button ${button.textContent} cut`);
            }
          }
          const headings = [...root.querySelectorAll(".action-heading")];
          for (const heading of headings) {
            if (outside(textBox(heading), heading.getBoundingClientRect())) {
              found.push(`heading ${heading.textContent} spills`);
            }
          }
          headings.forEach((a, i) =>
            headings.slice(i + 1).forEach((b) => {
              const [x, y] = [textBox(a), textBox(b)];
              if (
                x.right > y.left &&
                y.right > x.left &&
                x.bottom > y.top &&
                y.bottom > x.top
              ) {
                found.push(`${a.textContent} meets ${b.textContent}`);
              }
            })
          );
          // A folded grid repeats its headings; a rule stands between folds.
          const names = headings.map((heading) => heading.textContent);
          const second = names.indexOf(names[0], 1);
          if (second > 0) {
            const [end, start] = [
              textBox(headings[second - 1]),
              textBox(headings[second]),
            ];
            const apart = [...root.querySelectorAll(".action-fold-gap")].some(
              (gap) => {
                const rule = gap.getBoundingClientRect();
                return rule.left >= end.right && rule.right <= start.left;
              }
            );
            if (!apart) found.push("folds run together");
          }
          return found;
        });
        expect(faults).toEqual([]);
      });
    }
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

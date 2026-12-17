import fs from "node:fs";
import { test, expect } from "@playwright/test";
import { z } from "zod";
import {
  assertNoConsoleErrors,
  trackConsoleMessages,
  waitForSettledTable,
  playWithBots,
} from "./helpers";
import { openSavedGame, playedGame } from "./savedTable";

// Tests: frontend/src/components/RoleTable.tsx

const games = fs
  .readdirSync("rules", { withFileTypes: true })
  .filter(
    (entry) =>
      entry.isDirectory() && fs.existsSync(`rules/${entry.name}/meta.json`)
  )
  .map((entry) => entry.name)
  .sort();
const seatsSchema = z.object({
  players: z.array(z.object({ id: z.string() })).min(1),
});

const phones = [
  { name: "phone", width: 390, height: 844 },
  { name: "phone on its side", width: 844, height: 390 },
  // A 1080x2400 Android phone on its side, between its system bars.
  { name: "Android phone on its side", width: 914, height: 363 },
];

/** Positions whose crowded piles once covered or pushed out other cards. */
const crowded: {
  rulesId: string;
  moves: number;
  seed?: string;
  prefer?: Parameters<typeof playedGame>[3];
}[] = [
  { rulesId: "ristiseiska", moves: 40 },
  { rulesId: "canasta", moves: 100 },
  // South takes the discard pile whenever it may: two rows of team melds.
  {
    rulesId: "canasta",
    moves: 200,
    seed: "CROWD-3",
    prefer: (intent, seat) =>
      seat === "S" && intent.type === "move" && intent.fromPileId === "discard",
  },
  // The hand is over: the bar holds the scores and the next round.
  { rulesId: "canasta", moves: 128 },
  { rulesId: "burraco", moves: 120 },
  { rulesId: "shithead", moves: 20 },
];

test.use({ reducedMotion: "reduce" });

/**
 * Cards and seat pods of one area of the table that cover cards or pods of
 * another, cards the table or the screen cuts off, and face-up cards in the
 * middle too small to read, an empty place for the viewer's hand, and a
 * hand off the table's centre, or a pod not over it (upright) or beside it
 * (on its side). Cards overlap on purpose only within a pile. A row that
 * scrolls shows only part of its cards, opening at its top card; the rest
 * stay reachable by scrolling. Laid cards all show without scrolling, and the
 * names over the middle's piles cover no seat. The turn bar covers no card.
 */
function cardCollisions(table: Element): string[] {
  /** The part of an element its scrolling row shows, or all of it. */
  const shownPart = (el: Element): DOMRect => {
    const rect = el.getBoundingClientRect();
    const scroller = el.closest(".role-table-scroll");
    if (!scroller) return rect;
    const view = scroller.getBoundingClientRect();
    const left = Math.max(rect.left, view.left);
    const right = Math.min(rect.right, view.right);
    return new DOMRect(left, rect.top, Math.max(0, right - left), rect.height);
  };
  const areas = [
    ".role-table-others",
    ".role-table-side",
    ".role-table-middle",
    ".role-table-laid",
    ".role-table-hand",
  ];
  const bounds = table.getBoundingClientRect();
  const items = areas.flatMap((area) =>
    [
      ...table.querySelectorAll(
        `${area} [data-testid^="card:"], ${area} .seat-pod`
      ),
    ]
      .filter((el) => !el.closest(".role-table-hidden-hand"))
      .map((el) => ({
        area,
        id:
          el.getAttribute("data-testid") === "seat-pod"
            ? `seat ${el.getAttribute("aria-label")}`
            : el.getAttribute("data-testid"),
        rect: shownPart(el),
      }))
      .filter(({ rect }) => rect.width > 0)
  );
  for (const name of table.querySelectorAll(
    '.role-table-middle [data-testid^="pile-name:"]'
  )) {
    items.push({
      area: ".role-table-middle",
      id: name.getAttribute("data-testid"),
      rect: name.getBoundingClientRect(),
    });
  }
  // On its side the bar of prompt and actions is a panel over the table.
  const bar = document.querySelector(".turn-bar");
  if (bar) {
    items.push({
      area: ".turn-bar",
      id: "the turn bar",
      rect: bar.getBoundingClientRect(),
    });
  }
  const cards = items.filter((item) => item.id?.startsWith("card:"));
  const found: string[] = [];
  for (const laid of table.querySelectorAll(".role-table-laid")) {
    const view = laid.getBoundingClientRect();
    for (const card of laid.querySelectorAll('[data-testid^="card:"]')) {
      const rect = card.getBoundingClientRect();
      if (rect.top < view.top - 1 || rect.bottom > view.bottom + 1) {
        found.push(
          `${card.getAttribute("data-testid")} is scrolled out of sight`
        );
      }
    }
  }
  const hand = cards.filter((card) => card.area === ".role-table-hand");
  if (hand.length > 0) {
    const left = Math.min(...hand.map((card) => card.rect.left));
    const right = Math.max(...hand.map((card) => card.rect.right));
    const off = (left + right) / 2 - (bounds.left + bounds.right) / 2;
    if (Math.abs(off) > 4) {
      found.push(`your hand is ${Math.round(off)}px off the table's centre`);
    }
    const pod = table
      .querySelector(".role-table-hand .seat-pod")
      ?.getBoundingClientRect();
    const top = Math.min(...hand.map((card) => card.rect.top));
    const bottom = Math.max(...hand.map((card) => card.rect.bottom));
    // Upright, the pod sits centred over the hand; on its side, just to the
    // hand's left, level with the cards.
    if (pod && window.innerWidth <= window.innerHeight) {
      if (Math.abs((pod.left + pod.right) / 2 - (left + right) / 2) > 4) {
        found.push("your pod is not centred over your hand");
      }
    } else if (pod) {
      const gap = left - pod.right;
      if (gap < 0 || gap > 16 || pod.top < top - 1 || pod.bottom > bottom + 1) {
        found.push(`your pod is not beside your hand (gap ${Math.round(gap)})`);
      }
    }
  }
  // Cards kept out of sight (another seat's hand, won cards) sit at the
  // centre of their seat's pod, so cards travel to and from the pod.
  for (const hidden of table.querySelectorAll(".role-table-hidden-hand")) {
    const pod = hidden
      .closest(".role-table-pod")
      ?.querySelector(".seat-pod")
      ?.getBoundingClientRect();
    const at = hidden.getBoundingClientRect();
    if (
      !pod ||
      Math.abs(at.left + at.width / 2 - (pod.left + pod.width / 2)) > 2 ||
      Math.abs(at.top + at.height / 2 - (pod.top + pod.height / 2)) > 2
    ) {
      found.push("cards kept out of sight are not at their seat's pod");
    }
  }
  if (table.querySelector(".role-table-hand .pile-empty-placeholder")) {
    found.push("your empty hand leaves an empty place");
  }
  for (const scroller of table.querySelectorAll(".role-table-scroll")) {
    const view = scroller.getBoundingClientRect();
    const top = scroller
      .querySelector('[data-topcard="true"]')
      ?.getBoundingClientRect();
    if (!top || top.left < view.left - 1 || top.right > view.right + 1) {
      found.push("a scrolling row opens away from its top card");
    }
  }
  for (const { area, id, rect } of cards) {
    if (
      area === ".role-table-middle" &&
      !id?.startsWith("card:back") &&
      rect.height < 40
    ) {
      found.push(`${area} ${id} is too small to read`);
    }
    if (
      rect.left < Math.max(bounds.left, 0) - 1 ||
      rect.top < Math.max(bounds.top, 0) - 1 ||
      rect.right > Math.min(bounds.right, window.innerWidth) + 1 ||
      rect.bottom > Math.min(bounds.bottom, window.innerHeight) + 1
    ) {
      found.push(`${area} ${id} is cut off`);
    }
  }
  for (const [i, a] of items.entries()) {
    for (const b of items.slice(i + 1)) {
      if (
        a.area !== b.area &&
        a.rect.left < b.rect.right - 1 &&
        b.rect.left < a.rect.right - 1 &&
        a.rect.top < b.rect.bottom - 1 &&
        b.rect.top < a.rect.bottom - 1
      ) {
        found.push(`${a.area} ${a.id} covers ${b.area} ${b.id}`);
      }
    }
  }
  return found;
}

test("team melds leave room for the seats and hand on a short phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openSavedGame(page, await playedGame("canasta", 100));
  await waitForSettledTable(page);
  await expect
    .poll(() => page.getByTestId("role-table").evaluate(cardCollisions), {
      timeout: 5000,
    })
    .toEqual([]);
});

for (const phone of phones) {
  test.describe(phone.name, () => {
    test.use({
      viewport: { width: phone.width, height: phone.height },
      isMobile: true,
      hasTouch: true,
    });

    for (const { rulesId, moves, seed, prefer } of crowded) {
      test(`${rulesId} after ${moves} moves${seed ? ` (${seed})` : ""}: no cards or seats cover others`, async ({
        page,
      }) => {
        const errors = trackConsoleMessages(page);
        await openSavedGame(
          page,
          await playedGame(rulesId, moves, seed, prefer)
        );
        await waitForSettledTable(page);
        // Piles ease into their size; measure once they are there.
        await page.waitForFunction(
          () =>
            !document
              .getAnimations()
              .some(
                (animation) =>
                  animation instanceof CSSTransition &&
                  animation.playState === "running"
              )
        );
        // The table sizes its areas once it has measured itself.
        await expect
          .poll(() => page.getByTestId("role-table").evaluate(cardCollisions), {
            timeout: 5000,
          })
          .toEqual([]);
        assertNoConsoleErrors(errors);
      });
    }

    // Upright only: on its side a phone keeps the suits in one row.
    for (const moves of phone.height > phone.width ? [12, 40] : []) {
      test(`Ristiseiska's suits keep two rows of two after ${moves} moves`, async ({
        page,
      }) => {
        await openSavedGame(page, await playedGame("ristiseiska", moves));
        await waitForSettledTable(page);
        // Piles ease into their size; measure once they are there.
        await page.waitForFunction(
          () =>
            !document
              .getAnimations()
              .some(
                (animation) =>
                  animation instanceof CSSTransition &&
                  animation.playState === "running"
              )
        );
        const rowOf = async (suit: string) => {
          const box = (await page
            .getByTestId(`pile:${suit}-table`)
            .boundingBox())!;
          return Math.round(box.y + box.height / 2);
        };
        // The table lays the middle out in rows once it knows its own size.
        const rows = () =>
          Promise.all(["clubs", "diamonds", "hearts", "spades"].map(rowOf));
        await expect
          .poll(async () => {
            const [clubs, , hearts] = await rows();
            return hearts > clubs;
          })
          .toBe(true);
        const [clubs, diamonds, hearts, spades] = await rows();
        expect(
          Math.abs(diamonds - clubs),
          "diamonds beside clubs"
        ).toBeLessThan(3);
        expect(Math.abs(spades - hearts), "spades beside hearts").toBeLessThan(
          3
        );
        expect(hearts, "hearts and spades below").toBeGreaterThan(clubs);
      });
    }

    test("a pile in the middle keeps its name above it once it has cards", async ({
      page,
    }) => {
      await openSavedGame(page, await playedGame("gin-rummy", 1));
      await waitForSettledTable(page);
      // Piles ease into their size; measure once they are there.
      await page.waitForFunction(
        () =>
          !document
            .getAnimations()
            .some(
              (animation) =>
                animation instanceof CSSTransition &&
                animation.playState === "running"
            )
      );
      for (const id of ["deck", "discard"]) {
        const name = page.getByTestId(`pile-name:${id}`);
        await expect(name).toBeVisible();
        const [nameBottom, frameTop] = await name.evaluate((el) => [
          el.getBoundingClientRect().bottom,
          el.closest(".pile-frame")!.getBoundingClientRect().top,
        ]);
        expect(nameBottom, `${id}: above its pile`).toBeLessThanOrEqual(
          frameTop
        );
      }
    });

    // Ten moves into Cribbage the first seat can only say Go; 19 into Crazy
    // Eights it chooses one of four suits.
    for (const [rulesId, moves] of [
      ["cribbage", 10],
      ["crazy-eights", 19],
    ] as const) {
      test(`when actions are all you can do, your hand steps back (${rulesId})`, async ({
        page,
      }) => {
        await openSavedGame(page, await playedGame(rulesId, moves));
        await waitForSettledTable(page);
        // The actions stay in the bar, in full light.
        const bar = page.getByTestId("turn-bar");
        const action = bar.locator('[data-testid^="bar-action:"]').first();
        await expect(action).toBeVisible();
        const styleOf = (selector: string, property: "filter" | "opacity") =>
          page
            .locator(selector)
            .first()
            .evaluate((el, name) => getComputedStyle(el)[name], property);
        // Your hand's cards fade; the table and the bar stay clear, so the
        // table can be read for the choice.
        await expect
          .poll(() => styleOf(".role-table-hand [data-my-hand]", "opacity"))
          .toBe("0.45");
        expect(await styleOf(".role-table-my-pod", "opacity")).toBe("1");
        expect(await styleOf(".role-table-ring", "filter")).toBe("none");
        expect(await styleOf(".role-table-ring", "opacity")).toBe("1");
        expect(await styleOf(".turn-bar", "opacity")).toBe("1");
        if (rulesId === "crazy-eights") {
          // Choosing a suit hands the turn on; the hand comes back.
          await action.click();
          await expect
            .poll(() => styleOf(".role-table-hand [data-my-hand]", "opacity"))
            .toBe("1");
        }
      });
    }

    test("cards you can play glow steadily, with no endless animation", async ({
      page,
    }) => {
      await openSavedGame(page, await playedGame("golf", 3));
      await waitForSettledTable(page);
      const stock = page
        .getByTestId("pile-top:deck")
        .locator('[data-testid^="card:"]')
        .first();
      await expect(stock.locator(".card-attention-glow")).toHaveCount(1);
      const endless = await page.evaluate(
        () =>
          document
            .getAnimations()
            .filter(
              (animation) =>
                animation.effect?.getComputedTiming().iterations === Infinity &&
                (animation.effect as KeyframeEffect).target?.closest(
                  '[data-testid^="card:"]'
                )
            ).length
      );
      expect(endless).toBe(0);
    });

    test("a full row of bids keeps every label whole", async ({ page }) => {
      await openSavedGame(page, await playedGame("joker", 80));
      await waitForSettledTable(page);
      const panel = page.locator(
        '.action-panel-slot[data-open="true"] .actions-grid'
      );
      await expect(panel).toBeVisible();
      const clipped = await panel
        .locator("button")
        .evaluateAll((buttons) =>
          buttons
            .filter(
              (button) =>
                button.scrollWidth > button.clientWidth + 1 ||
                button.scrollHeight > button.clientHeight + 1
            )
            .map((button) => button.textContent)
        );
      expect(clipped).toEqual([]);
      const bounds = await panel.boundingBox();
      expect(bounds).not.toBeNull();
      for (const item of await page
        .locator(
          '.role-table-side .seat-pod, .role-table-hand [data-testid^="card:"]'
        )
        .all()) {
        const box = await item.boundingBox();
        if (!box) continue;
        expect(
          bounds!.x >= box.x + box.width ||
            bounds!.x + bounds!.width <= box.x ||
            bounds!.y >= box.y + box.height ||
            bounds!.y + bounds!.height <= box.y
        ).toBe(true);
      }
      for (const item of await page
        .locator('.role-table-middle [data-testid^="pile:"]')
        .all()) {
        const box = await item.boundingBox();
        if (!box) continue;
        expect(
          bounds!.x >= box.x + box.width ||
            bounds!.x + bounds!.width <= box.x ||
            bounds!.y >= box.y + box.height ||
            bounds!.y + bounds!.height <= box.y,
          "the bids leave the middle's piles in view"
        ).toBe(true);
      }
      const choice = panel.locator("button:enabled").first();
      await choice.tap();
      await expect(panel.locator("button:enabled")).toHaveCount(0);
    });

    test("the stock and trick stay put between bidding and play", async ({
      page,
    }) => {
      const positions = [];
      for (const moves of [1, 12]) {
        await openSavedGame(page, await playedGame("joker", moves));
        await waitForSettledTable(page);
        await expect(page.getByTestId("turn-bar")).toContainText(
          moves === 1 ? "bid" : "play a card"
        );
        positions.push({
          stock: await page.getByTestId("pile:deck").boundingBox(),
          trick: await page
            .getByTestId("pile:trick")
            .locator("../..")
            .boundingBox(),
        });
      }
      for (const pile of ["stock", "trick"] as const) {
        const before = positions[0][pile]!;
        const after = positions[1][pile]!;
        expect(before).not.toBeNull();
        expect(after).not.toBeNull();
        for (const key of ["x", "y", "width", "height"] as const) {
          expect(
            Math.abs(before[key] - after[key]),
            `${pile} ${key}: ${before[key]} to ${after[key]}`
          ).toBeLessThanOrEqual(2);
        }
      }
    });

    test("Golf gives the two boxed card areas equal space", async ({
      page,
    }) => {
      await openSavedGame(page, await playedGame("golf", 3));
      await waitForSettledTable(page);
      const other = await page
        .locator(".role-table-others .is-boxed")
        .boundingBox();
      const mine = await page
        .locator(".role-table-mine.is-boxed")
        .boundingBox();
      expect(other).not.toBeNull();
      expect(mine).not.toBeNull();
      expect(Math.abs(mine!.width - other!.width)).toBeLessThanOrEqual(8);
      expect(Math.abs(mine!.height - other!.height)).toBeLessThanOrEqual(12);
      if (page.viewportSize()!.width > page.viewportSize()!.height) {
        const overflow = await page
          .locator(".role-table-mine .role-table-laid")
          .evaluate((element) => element.scrollWidth - element.clientWidth);
        expect(overflow).toBeLessThanOrEqual(0);
      }
      const prompt = await page.getByTestId("turn-bar").boundingBox();
      const draw = await page.getByTestId("pile:P1-draw").boundingBox();
      expect(prompt).not.toBeNull();
      expect(draw).not.toBeNull();
      expect(
        prompt!.x >= draw!.x + draw!.width ||
          prompt!.x + prompt!.width <= draw!.x ||
          prompt!.y >= draw!.y + draw!.height ||
          prompt!.y + prompt!.height <= draw!.y
      ).toBe(true);
      const stock = await page.getByTestId("pile-top:deck").boundingBox();
      expect(stock).not.toBeNull();
      await page.touchscreen.tap(
        stock!.x + stock!.width / 2,
        stock!.y + stock!.height / 2
      );
      const target = page.locator(
        '[data-testid="pile:P1-draw"][data-droptarget="true"]'
      );
      await target.tap();
      await expect(
        page.getByTestId("pile:P1-draw").locator('[data-testid^="card:"]')
      ).toHaveCount(1);
    });

    test("Golf keeps your cards and the draw place still as a card is taken", async ({
      page,
    }) => {
      await openSavedGame(page, await playedGame("golf", 3));
      await waitForSettledTable(page);
      const box = (id: string) =>
        page.getByTestId(`pile:${id}`).boundingBox() as Promise<{
          x: number;
          y: number;
          width: number;
          height: number;
        }>;
      // The draw place is kept, empty, beside your four cards, at a card's
      // size (piles ease into their size, so wait for it).
      await expect
        .poll(async () =>
          Math.round(
            (await box("P1-draw")).height - (await box("P1-far-left")).height
          )
        )
        .toBe(0);
      const [draw, farLeft, nearLeft] = await Promise.all([
        box("P1-draw"),
        box("P1-far-left"),
        box("P1-near-left"),
      ]);
      if (page.viewportSize()!.height > page.viewportSize()!.width) {
        // Upright, your cards lie two by two, the far ones above, with the
        // draw place beside them.
        expect(draw.x + draw.width).toBeLessThanOrEqual(farLeft.x);
        expect(farLeft.y + farLeft.height).toBeLessThanOrEqual(nearLeft.y);
      }
      await page
        .getByTestId("pile-top:deck")
        .locator('[data-testid^="card:"]')
        .dispatchEvent("click");
      const target = page.locator(
        '[data-testid="pile:P1-draw"][data-droptarget="true"]'
      );
      await expect(target, "the place to take it to").toBeVisible();
      await target.dispatchEvent("click");
      await expect(
        page.getByTestId("pile:P1-draw").locator('[data-testid^="card:"]')
      ).toHaveCount(1);
      // Your cards stay where they were.
      const moved = async () => {
        const now = await box("P1-far-left");
        return Math.max(
          Math.abs(now.x - farLeft.x),
          Math.abs(now.y - farLeft.y)
        );
      };
      await expect.poll(moved).toBeLessThanOrEqual(2);
    });

    test("Shithead keeps each opponent's pod and table cards together, face up on face down", async ({
      page,
    }) => {
      await openSavedGame(page, await playedGame("shithead", 20));
      await waitForSettledTable(page);
      // Each opponent is one box in the band at the top, none at a side.
      const boxes = page.locator(
        ".role-table-others .role-table-seat.is-boxed"
      );
      await expect(boxes).toHaveCount(2);
      await expect(page.locator(".role-table-side .seat-pod")).toHaveCount(0);
      for (const seat of ["P2", "P3"]) {
        const box = boxes.filter({
          has: page.locator(`[data-seat-id="${seat}"]`),
        });
        await expect(box.getByTestId(`stack:${seat}-down`)).toHaveCount(1);
        const [down, up] = await Promise.all([
          box.getByTestId(`pile:${seat}-down`).boundingBox(),
          box.getByTestId(`pile:${seat}-up`).boundingBox(),
        ]);
        // The face-up cards lie over the face-down ones, set a little lower.
        expect(Math.abs(up!.x - down!.x)).toBeLessThan(2);
        expect(up!.y).toBeGreaterThan(down!.y);
        expect(up!.y).toBeLessThan(down!.y + down!.height);
      }
    });

    for (const rulesId of ["kasino", "scopa"]) {
      test(`${rulesId} captures through its capture place, beside the table`, async ({
        page,
      }) => {
        await openSavedGame(page, await playedGame(rulesId, 3));
        await waitForSettledTable(page);
        const hand = page
          .getByTestId("pile:P1-hand")
          .locator('[data-testid^="card:"]');
        const before = await hand.count();
        const capture = page.locator(
          '[data-testid="pile:capture"][data-droptarget="true"]'
        );
        // The first card in hand that can take something.
        let found = false;
        for (let i = 0; i < (await hand.count()) && !found; i++) {
          await hand.nth(i).dispatchEvent("click");
          found = (await capture.count()) > 0;
          if (!found) await hand.nth(i).dispatchEvent("click");
        }
        expect(found, "a card in hand can capture").toBe(true);
        // Piles ease into their size; measure once they are there.
        await page.waitForFunction(
          () =>
            !document
              .getAnimations()
              .some(
                (animation) =>
                  animation instanceof CSSTransition &&
                  animation.playState === "running"
              )
        );
        const place = (await page.getByTestId("pile:capture").boundingBox())!;
        await capture.dispatchEvent("click");
        // The hand, not the table: the bot may lay a card right after.
        await expect.poll(() => hand.count()).toBeLessThan(before);
        // The capture place stays about where it was as the table shrinks;
        // the rows around it may resize, so its centre is compared.
        await expect
          .poll(async () => {
            const now = (await page.getByTestId("pile:capture").boundingBox())!;
            return Math.max(
              Math.abs(now.x + now.width / 2 - (place.x + place.width / 2)),
              Math.abs(now.y + now.height / 2 - (place.y + place.height / 2))
            );
          })
          .toBeLessThanOrEqual(20);
      });
    }

    test("a tapped card in your row lifts in full", async ({ page }) => {
      await page.addInitScript(() =>
        localStorage.setItem("move-type", JSON.stringify("click"))
      );
      await openSavedGame(page, await playedGame("shithead", 1));
      await waitForSettledTable(page);
      const card = page
        .getByTestId("pile:P1-up")
        .locator('[data-testid^="card:"]')
        .last();
      await card.dispatchEvent("click");
      // The lift is a short transition; measure once it is over.
      await page.waitForTimeout(400);
      const [top, rowTop] = await card.evaluate((el) => [
        el.getBoundingClientRect().top,
        el.closest(".role-table-laid")!.getBoundingClientRect().top,
      ]);
      expect(top, "the card's top is inside its row").toBeGreaterThanOrEqual(
        rowTop - 0.5
      );
    });

    test("the turn prompt leaves the last card of a full hand clear", async ({
      page,
    }) => {
      await openSavedGame(page, await playedGame("gin-rummy", 20));
      await waitForSettledTable(page);
      const card = (await page
        .locator(".role-table-hand .card-face-front img")
        .last()
        .boundingBox())!;
      const bar = (await page.getByTestId("turn-bar").boundingBox())!;
      expect(
        card.x + card.width <= bar.x || card.y + card.height <= bar.y
      ).toBe(true);
    });

    test("Golf shows all four of your cards", async ({ page }) => {
      await openSavedGame(page, await playedGame("golf", 1));
      await waitForSettledTable(page);
      for (const place of [
        "far-left",
        "far-right",
        "near-left",
        "near-right",
      ]) {
        await expect(
          page
            .getByTestId(`pile:P1-${place}`)
            .locator('[data-testid^="card:"]'),
          place
        ).toBeVisible();
      }
    });

    test("a tap anywhere in the middle plays to its only place for the card", async ({
      page,
    }) => {
      await openSavedGame(page, await playedGame("briscola", 1));
      await waitForSettledTable(page);
      const trick = page
        .getByTestId("pile:trick")
        .locator('[data-testid^="card:"]');
      const before = await trick.count();
      await page
        .getByTestId("pile:P1-hand")
        .locator('[data-testid^="card:"]')
        .first()
        .dispatchEvent("click");
      await expect(
        page.locator('[data-testid="pile:trick"][data-droptarget="true"]'),
        "the card is chosen"
      ).toHaveCount(1);
      // The middle itself, away from its piles. A click event rather than a
      // pointer, which a view transition's overlay would take.
      await page.locator(".role-table-middle").dispatchEvent("click");
      await expect(trick).toHaveCount(before + 1);
    });

    test("Skruuvi's bidding box names its columns once, buttons one line each", async ({
      page,
    }) => {
      await openSavedGame(page, await playedGame("skruuvi", 1));
      await waitForSettledTable(page);
      const box = page.locator(".action-panel-slot[data-open='true']");
      await expect(box).toBeVisible();
      await expect(
        box.getByText("Misère", { exact: true }).first()
      ).toBeVisible();
      await expect(box.getByRole("button", { name: "Misère" })).toHaveCount(0);
      const misere = box.getByTestId("action:bid:1:misere");
      await expect(misere).toHaveText("1");
      const [low, suit] = await Promise.all([
        misere.boundingBox(),
        box.getByTestId("action:bid:1:spades").boundingBox(),
      ]);
      expect(low!.height, "one line, like a suit bid").toBeLessThanOrEqual(
        suit!.height + 1
      );
    });

    test("the bidding box sits between the seats and above the hand", async ({
      page,
    }) => {
      await openSavedGame(page, await playedGame("bridge", 1));
      const panel = page.locator(".action-panel-slot[data-open='true']");
      await expect(panel).toBeVisible();
      await page.waitForFunction(
        () =>
          !document
            .getAnimations()
            .some(
              (animation) =>
                animation instanceof CSSTransition &&
                animation.playState === "running"
            )
      );
      const covered = await page.evaluate(() => {
        const box = document
          .querySelector(".action-panel-slot[data-open='true']")!
          .getBoundingClientRect();
        return [
          ...document.querySelectorAll(
            '.role-table .seat-pod, .role-table-hand [data-testid^="card:"]'
          ),
        ]
          .filter((el) => !el.closest(".role-table-hidden-hand"))
          .filter((el) => {
            const r = el.getBoundingClientRect();
            return (
              r.left < box.right - 1 &&
              box.left < r.right - 1 &&
              r.top < box.bottom - 1 &&
              box.top < r.bottom - 1
            );
          })
          .map(
            (el) =>
              el.getAttribute("aria-label") ?? el.getAttribute("data-testid")
          );
      });
      expect(covered, "the box leaves every seat and the hand in view").toEqual(
        []
      );
      for (const status of await page
        .locator(".role-table .seat-pod-status")
        .all()) {
        await expect(status, "every seat shows its cards").toBeVisible();
      }
      // Every choice is reachable: scrolled to its end, the box shows the
      // last one whole, not cut off by the box or anything around it. The
      // table's middle is sized from measurements after transitions end, so
      // the box is measured until it settles.
      const passShown = () =>
        page.evaluate(() => {
          const box = document.querySelector<HTMLElement>(
            ".action-panel-slot .header-protrude"
          )!;
          box.scrollTop = box.scrollHeight;
          const view = box.getBoundingClientRect();
          const pass = document
            .querySelector('[data-testid="action:pass"]')!
            .getBoundingClientRect();
          return (
            pass.top >= view.top - 1 &&
            pass.bottom <= view.bottom + 1 &&
            pass.bottom <= window.innerHeight
          );
        });
      await expect
        .poll(passShown, {
          message: "Pass shows whole once the box is scrolled",
        })
        .toBe(true);
    });

    for (const rulesId of games) {
      test(`${rulesId}: the dealt table is arranged for a phone`, async ({
        page,
      }) => {
        const errors = trackConsoleMessages(page);
        const pageErrors: string[] = [];
        page.on("pageerror", (error) => pageErrors.push(error.message));
        const { players } = seatsSchema.parse(
          JSON.parse(
            fs.readFileSync(
              `rules/${rulesId}/${rulesId}.initial-state.json`,
              "utf8"
            )
          )
        );

        await page.goto("/?offline=1");
        await page.getByTestId(`game-tile:${rulesId}`).click();
        // A table of bots deals by itself.
        await playWithBots(page);

        // Bots may keep playing for a while after the deal, so the table need
        // not settle; the deal is over once the viewer has cards in front of
        // them, in hand or laid out (some games deal to the table only).
        await expect(page.getByTestId("role-table")).toBeVisible();
        await expect(
          page
            .locator(
              '.role-table-hand [data-testid^="card:"], .role-table-laid [data-testid^="card:"]'
            )
            .first()
        ).toBeVisible({ timeout: 30000 });
        await expect(page.getByTestId("seat-pod")).toHaveCount(players.length);
        const overlaps = await page
          .getByTestId("game-table")
          .evaluate((table) => {
            const menu = table
              .querySelector("#tutorial-menu-btn")!
              .getBoundingClientRect();
            return [...table.querySelectorAll(".role-table-others .seat-pod")]
              .filter((pod) => {
                const rect = pod.getBoundingClientRect();
                return (
                  rect.left < menu.right &&
                  rect.right > menu.left &&
                  rect.top < menu.bottom &&
                  rect.bottom > menu.top
                );
              })
              .map((pod) => pod.getAttribute("aria-label"));
          });
        expect(overlaps, "the menu leaves every seat pod visible").toEqual([]);
        const truncated = await page
          .locator(".role-table .seat-pod-name")
          .evaluateAll((names) =>
            names
              .filter((name) => name.scrollWidth > name.clientWidth + 1)
              .map((name) => name.textContent)
          );
        expect(truncated, "every seat name shows in full").toEqual([]);
        // Cards a seat keeps out of sight rest on its pod, so cards dealt or
        // won travel to the pod's centre.
        // Cards still easing onto the pod count as arriving, not as misplaced.
        const offPod = () =>
          page.getByTestId("role-table").evaluate((tableEl) =>
            [...tableEl.querySelectorAll(".role-table-pod")].flatMap(
              (place) => {
                const pod = place
                  .querySelector('[data-testid="seat-pod"]')!
                  .getBoundingClientRect();
                return [
                  ...place.querySelectorAll(
                    '.role-table-hidden-hand [data-testid^="card:"]'
                  ),
                ]
                  .map((card) => card.getBoundingClientRect())
                  .map((card) => [
                    card.left + card.width / 2 - (pod.left + pod.width / 2),
                    card.top + card.height / 2 - (pod.top + pod.height / 2),
                  ])
                  .filter(([dx, dy]) => Math.abs(dx) > 2 || Math.abs(dy) > 2)
                  .map(
                    ([dx, dy]) =>
                      `${place.querySelector('[data-testid="seat-pod"]')!.getAttribute("data-seat-id")}: ${Math.round(dx)},${Math.round(dy)}`
                  );
              }
            )
          );
        await expect
          .poll(offPod, {
            message: "hidden cards rest on their pod's centre",
            timeout: 5000,
          })
          .toEqual([]);
        if (rulesId === "bridge") {
          const places = await page
            .getByTestId("role-table")
            .evaluate((tableEl) => {
              const middle = tableEl
                .querySelector(".role-table-middle")!
                .getBoundingClientRect();
              return [
                ...tableEl.querySelectorAll(
                  '.seat-pod:not(.is-mine)[data-testid="seat-pod"]'
                ),
              ]
                .map((pod) => pod.getBoundingClientRect())
                .map((rect) => {
                  const x = rect.left + rect.width / 2;
                  const y = rect.top + rect.height / 2;
                  const beside = y > middle.top && y < middle.bottom;
                  if (beside && x < middle.left) return "left";
                  if (beside && x > middle.right) return "right";
                  return rect.bottom <= middle.top ? "top" : "elsewhere";
                })
                .sort();
            });
          expect(places, "partner opposite, opponents either side").toEqual([
            "left",
            "right",
            "top",
          ]);
        }
        assertNoConsoleErrors(errors);
        expect(pageErrors).toEqual([]);
      });
    }
  });
}

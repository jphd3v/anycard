import { test, expect, type Page } from "@playwright/test";
import { waitForSettledTable, playWithBots } from "./helpers";
import { openSavedGame, playedGame } from "./savedTable";

// Tests: frontend/src/components/Pile.tsx, frontend/src/hooks/useCardSizing.ts

test.use({ reducedMotion: "reduce" });

const box = (page: Page, testId: string) =>
  page.getByTestId(testId).boundingBox();

test("idle meld places leave play centred on the cloth", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openSavedGame(page, await playedGame("gin-rummy", 20), "game-table");
  await waitForSettledTable(page);
  // On a busy machine the piles can still shift for a moment after the table
  // settles, so wait for the final layout instead of measuring the first one.
  await expect
    .poll(async () => {
      const hand = (await box(page, "pile:P1-hand"))!;
      const stock = (await box(page, "pile:deck"))!;
      const discard = (await box(page, "pile:discard"))!;
      return Math.max(
        Math.abs(hand.x + hand.width / 2 - 720),
        Math.abs((stock.x + discard.x + discard.width) / 2 - 720)
      );
    })
    .toBeLessThan(2);
});

test("a long name at a side seat stays clear of team cards", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openSavedGame(page, await playedGame("canasta", 100), "game-table");
  await waitForSettledTable(page);
  const seat = page.locator('.seat-pod[data-seat-id="E"]');
  // Offline opponents have short seat names. Give one a player's full name.
  await seat.locator(".seat-pod-name").evaluate(async (name) => {
    name.textContent = "Kaarina Koskinen";
    // Let the seat's resize observer shift the label inside the table.
    await new Promise((done) =>
      requestAnimationFrame(() => requestAnimationFrame(done))
    );
  });
  const melds = (await page
    .locator("[data-team-area]")
    .filter({ has: page.getByTestId("pile:A-meld-A") })
    .boundingBox())!;
  const label = (await seat.boundingBox())!;
  expect(label.x).toBeGreaterThan(melds.x + melds.width);
  expect(label.x + label.width).toBeLessThanOrEqual(1440);
});

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
]) {
  test(`a hand lines up with its neighbours and is at most 1.25 times the table's cards at ${viewport.width}x${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.goto("/?offline=1");
    await page.getByTestId("game-tile:briscola").click();
    await playWithBots(page);
    await waitForSettledTable(page);

    // Card sizes keep settling for a moment after the deal.
    await expect
      .poll(
        async () => {
          const hand = await box(page, "pile:P1-hand");
          const won = await box(page, "pile:P1-won");
          const trump = await box(page, "pile:briscola");
          if (!hand || !won || !trump) return "missing";
          if (Math.abs(hand.y - won.y) >= 1) return "misaligned";
          if (hand.height > trump.height * 1.25 + 1) return "too large";
          if (Math.abs(won.height - hand.height) >= 1) return "sizes differ";
          return "ok";
        },
        { timeout: 5000 }
      )
      .toBe("ok");
  });
}

// Rows take the height their zones' cards need, so a table of many melds
// keeps its cards large without cutting any off.
for (const { width, height, least } of [
  { width: 1366, height: 768, least: 70 },
  { width: 1024, height: 600, least: 40 },
]) {
  test(`a crowded table keeps cards large and whole at ${width}x${height}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await openSavedGame(
      page,
      await playedGame(
        "canasta",
        200,
        "CROWD-3",
        (intent, seat) =>
          seat === "S" &&
          intent.type === "move" &&
          intent.fromPileId === "discard"
      ),
      "game-table"
    );
    await waitForSettledTable(page);
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const cut: string[] = [];
            for (const zone of document.querySelectorAll("[data-zone]")) {
              const content = zone.lastElementChild;
              if (!content || getComputedStyle(content).overflow === "visible")
                continue;
              const z = zone.getBoundingClientRect();
              for (const part of zone.querySelectorAll(
                '[data-testid^="pile:"], .pile-name'
              )) {
                const r = part.getBoundingClientRect();
                if (
                  r.top < z.top - 1 ||
                  r.bottom > z.bottom + 1 ||
                  r.left < z.left - 1 ||
                  r.right > z.right + 1
                )
                  cut.push(part.getAttribute("data-testid") ?? part.className);
              }
            }
            return cut;
          }),
        { timeout: 5000 }
      )
      .toEqual([]);
    const deck = (await box(page, "pile:deck"))!;
    expect(deck.height).toBeGreaterThanOrEqual(least);
  });
}

test("your seat is at the bottom of the table, whatever was stored", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  // A stored choice to keep the table as the game draws it is not read.
  await page.addInitScript(() =>
    localStorage.setItem("auto-rotate-seat", "false")
  );
  await page.goto("/?offline=1");
  await page.getByTestId("game-tile:bridge").click();
  await playWithBots(page);
  await waitForSettledTable(page);
  const mine = await page.locator(".seat-pod.is-mine").boundingBox();
  expect(mine!.y, "your pod is in the lower half").toBeGreaterThan(450);
});

test("a trick collected off the grid flies to its winner's seat", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openSavedGame(page, await playedGame("bridge", 60), "game-table");
  await waitForSettledTable(page);

  // The landing cards exist only for the duration of a transition.
  const landing = page.evaluate(
    () =>
      new Promise<string | null>((resolve) => {
        const observer = new MutationObserver(() => {
          const card = document.querySelector(
            ".header-card-anchor [data-testid^='card:']"
          );
          if (!card) return;
          observer.disconnect();
          const bounds = card.getBoundingClientRect();
          const x = bounds.left + bounds.width / 2;
          const y = bounds.top + bounds.height / 2;
          const seat = [...document.querySelectorAll(".seat-pod")].find(
            (pod) => {
              const rect = pod.getBoundingClientRect();
              return (
                x >= rect.left &&
                x <= rect.right &&
                y >= rect.top &&
                y <= rect.bottom
              );
            }
          );
          resolve(seat?.getAttribute("data-seat-id") ?? null);
        });
        observer.observe(document.body, { childList: true, subtree: true });
      })
  );
  const playable = page
    .locator(
      '[data-playable-hand] [data-testid^="card:"]:not(:has(.card-immovable-dim))'
    )
    .first();
  await playable.click({ force: true, position: { x: 8, y: 8 } });
  await page.getByTestId("pile:trick").click({ force: true });
  expect(await landing).toBe("W");
});

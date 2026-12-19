import { test, expect, type Locator } from "@playwright/test";
import { waitForSettledTable } from "./helpers";
import { openSavedGame, playedGame } from "./savedTable";

// Tests: frontend/src/components/SeatPod.tsx

test.use({ reducedMotion: "reduce" });

test("dummy shows exactly which cards can follow suit", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 839 });
  await openSavedGame(page, await playedGame("bridge", 45, "BRIDGE-2"));
  await waitForSettledTable(page);
  const hand = page.getByTestId("pile:S-hand");
  await expect(hand.locator(".card-immovable-dim")).toHaveCount(10);
  const playable = hand.locator(".card-scene:has(.card-attention-glow)");
  expect(
    await playable.evaluateAll((cards) =>
      cards.map((card) => card.getAttribute("aria-label"))
    )
  ).toEqual(["2♥", "3♥", "6♥"]);
  const three = hand.getByRole("img", { name: "3♥" });
  await three.click({ position: { x: 8, y: 10 }, force: true });
  await expect(three).toHaveAttribute("data-selected", "true");
});

test("dummy dims with my hand when I am the one to play", async ({ page }) => {
  await openSavedGame(page, await playedGame("bridge", 160), "game-table");
  await waitForSettledTable(page);
  const mine = page.getByTestId("pile:N-hand");
  await expect(mine.locator(".card-attention-glow").first()).toBeVisible();
  const dummy = page.getByTestId("pile:W-hand");
  const cards = await dummy.locator('[data-testid^="card:"]').count();
  expect(cards).toBeGreaterThan(0);
  await expect(dummy.locator(".card-immovable-dim")).toHaveCount(cards);
  await expect(dummy.locator(".card-immovable-dim").first()).toHaveCSS(
    "filter",
    /brightness/
  );
});

/** Saved Bridge deals, played as North, with dummy at the top or a side. */
const deals = [
  // North declares 7NT redoubled; South, across, is dummy.
  { where: "across", moves: 45, dummy: "S" },
  // A later deal: East declares, so West, at a side, is dummy.
  { where: "at a side", moves: 160, dummy: "W" },
];

/** Every one-word piece of text in `pod` sits on one line. */
async function wordsWhole(pod: Locator) {
  return pod.evaluate((el) => {
    const broken: string[] = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent?.trim() ?? "";
      if (!text || /\s/.test(text)) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      if (range.getClientRects().length > 1) broken.push(text);
    }
    return broken;
  });
}

for (const size of [
  { name: "phone", width: 390, height: 844, mobile: true },
  { name: "small phone", width: 360, height: 780, mobile: true },
  { name: "phone on its side", width: 844, height: 390, mobile: true },
  { name: "tablet", width: 768, height: 1024, mobile: false },
  { name: "laptop", width: 1440, height: 900, mobile: false },
]) {
  test.describe(size.name, () => {
    test.use({
      viewport: { width: size.width, height: size.height },
      isMobile: size.mobile,
      hasTouch: size.mobile,
    });

    for (const deal of deals) {
      test(`Bridge names dummy ${deal.where}, every word whole`, async ({
        page,
      }) => {
        await openSavedGame(
          page,
          await playedGame("bridge", deal.moves),
          size.mobile ? "role-table" : "game-table"
        );
        await waitForSettledTable(page);
        const dummy = page
          .locator(`[data-testid="seat-pod"][data-seat-id="${deal.dummy}"]`)
          .first();
        await expect(dummy).toBeVisible();
        await expect(dummy).toHaveAttribute("aria-label", /, dummy/);
        await expect(dummy.getByText("dummy")).toBeVisible();
        expect(await wordsWhole(dummy), "words split over lines").toEqual([]);
        await expect(
          page.locator(
            `[data-testid="seat-pod"]:not([data-seat-id="${deal.dummy}"])`,
            { hasText: "dummy" }
          )
        ).toHaveCount(0);
      });
    }
  });
}

test.describe("phone, partnerships", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });

  test("Canasta names both partners over each team's melds", async ({
    page,
  }) => {
    await openSavedGame(page, await playedGame("canasta", 100));
    await waitForSettledTable(page);
    const captions = page.locator(".role-table-caption");
    await expect(captions.filter({ hasText: "West & East" })).toHaveCount(1);
    await expect(captions.filter({ hasText: "You & North" })).toHaveCount(1);
  });
});

test.describe("phone, auction", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });

  for (const rulesId of ["bridge", "skruuvi"]) {
    test(`${rulesId} lays each seat's calls by it until the bidding ends`, async ({
      page,
    }) => {
      await openSavedGame(page, await playedGame(rulesId, 10));
      await waitForSettledTable(page);
      const calls = page.getByTestId("seat-calls");
      // Every seat has bid by now, and its newest call stands out.
      await expect(calls).toHaveCount(4);
      await expect(calls.first().locator(".is-latest")).toHaveCount(1);
    });
  }

  test("bridge clears the calls once play begins", async ({ page }) => {
    await openSavedGame(page, await playedGame("bridge", 45));
    await waitForSettledTable(page);
    await expect(page.getByTestId("seat-calls")).toHaveCount(0);
  });
});

test("the declarer sees the dummy hand as the playing seat", async ({
  page,
}) => {
  const { readFileSync } = await import("node:fs");
  const { loadAndValidateGameConfig } =
    await import("../../backend/src/game-config.js");
  const state = await import("../../backend/src/state.js");
  const { replayMoves } =
    await import("../../backend/src/session/intent-pipeline.js");
  const { savedGameOf } =
    await import("../../backend/src/session/saved-games.js");
  const scenario = JSON.parse(
    readFileSync(
      "test/integration/scenarios/bridge/bridge-trick-caption.json",
      "utf8"
    )
  ) as {
    seed: string;
    intents: import("../../shared/schemas.js").ClientIntent[];
  };
  const gameId = "dummy-turn-ui";
  state.initGame({
    ...loadAndValidateGameConfig("bridge", scenario.seed),
    gameId,
  });
  for (const seat of ["E", "S", "W"]) state.setSeatBot(gameId, seat, true);
  const result = await replayMoves(
    gameId,
    scenario.intents.slice(0, 12).map((intent) => ({ ...intent, gameId }))
  );
  expect(result.refused).toBeUndefined();
  const save = savedGameOf(gameId)!;
  state.closeGame(gameId);
  await page.setViewportSize({ width: 390, height: 844 });
  await openSavedGame(page, save);
  await waitForSettledTable(page);
  await expect(
    page.locator('[data-testid="seat-pod"][data-seat-id="S"]')
  ).toHaveClass(/is-turn/);
  await expect(page.getByTestId("turn-bar")).toContainText("South");
});

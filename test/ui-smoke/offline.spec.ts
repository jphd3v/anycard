import { test, expect, type Page } from "@playwright/test";
import {
  assertNoConsoleErrors,
  exitGameViaMenu,
  trackConsoleMessages,
  openGameMenu,
  waitForSettledTable,
  waitForViewTransitions,
  playWithBots,
} from "./helpers";

// Routes the online server answers; offline play must not reach any of them.
const SERVER_ROUTE =
  /^\/(api\/[^/]+\/sync|active-games|config|healthz|games|rules)(\/|$)/;

function recordServerTraffic(page: Page): string[] {
  const traffic: string[] = [];
  const isServerRoute = (url: string) =>
    SERVER_ROUTE.test(new URL(url).pathname);
  // The dev server's own hot-reload socket is not the game server.
  page.on("websocket", (socket) => {
    if (isServerRoute(socket.url())) traffic.push(`websocket ${socket.url()}`);
  });
  page.on("request", (request) => {
    if (isServerRoute(request.url())) traffic.push(`http ${request.url()}`);
  });
  return traffic;
}

// Each dealt or played card animates in its own View Transition; reduced
// motion keeps them short so the game finishes within the test's time.
test.use({ reducedMotion: "reduce" });

/**
 * Opens the app offline and plays briscola against the bot from its page:
 * Play now goes straight to the table, P1 taken, and the cards are dealt.
 */
async function startOfflineBriscola(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.setItem("move-type", JSON.stringify("click"));
  });
  await page.goto("/?offline=1");
  await page.getByTestId("game-tile:briscola").click();
  await page.getByText("A particular deal").click();
  await page
    .getByLabel(/same seed deals the same cards/i)
    .fill("OFFLINE-BRISCOLA");
  await playWithBots(page);

  await expect(page.getByTestId("fill-with-bots")).toHaveCount(0);
  // A table of bots deals by itself.
}

/**
 * Plays P1's cards until the game ends or `plays` cards are down, then waits
 * until it is P1's turn again or the game is over. Returns whether it ended.
 */
async function playCards(page: Page, plays: number): Promise<boolean> {
  const winner = page.getByTestId("meta:winner");
  const hand = page.getByTestId("pile:P1-hand");
  // A card the seat may play right now renders as clickable.
  const playable = hand.locator('[data-testid^="card:"].cursor-pointer');
  const trick = page.getByTestId("pile:trick");
  const settled = () =>
    expect
      .poll(
        async () =>
          (await winner.textContent()) !== "" || (await playable.count()) > 0,
        { timeout: 30000 }
      )
      .toBe(true);

  // Real pointer clicks, near the card's corner because a fanned hand
  // overlaps. A card can only be picked once the table shows the latest
  // state, so picking may take a few tries; a picked card is never refused.
  // In click mode each card sits in a disabled drag handle that Playwright
  // would wait on, so the click is forced; it still lands where a finger would.
  const corner = { position: { x: 8, y: 8 }, force: true };
  const play = async (card: ReturnType<Page["locator"]>) => {
    await expect(async () => {
      if ((await card.getAttribute("data-selected")) !== "true") {
        await card.click({ ...corner, timeout: 2000 });
      }
      await expect(card).toHaveAttribute("data-selected", "true", {
        timeout: 1000,
      });
    }).toPass({ timeout: 30000 });
    await trick.click();
    await expect(card).toHaveCount(0, { timeout: 5000 });
  };

  for (let played = 0; played < plays; played += 1) {
    await settled();
    if ((await winner.textContent()) !== "") return true;
    await play(
      hand.getByTestId((await playable.first().getAttribute("data-testid"))!)
    );
    // A click while the bot answers must be ignored, not played late.
    const handCard = hand.locator('[data-testid^="card:"]').first();
    if ((await handCard.count()) > 0) await handCard.click(corner);
  }
  await settled();
  return (await winner.textContent()) !== "";
}

/** What P1 sees of the game: their hand and the deck count. */
async function tableAsSeen(page: Page) {
  const faces = await page
    .getByTestId("pile:P1-hand")
    .locator("img[alt]")
    .evaluateAll((images) =>
      images
        .map((image) => image.getAttribute("alt") ?? "")
        .filter((alt) => alt !== "Face-down card")
        .sort()
    );
  await openGameMenu(page);
  const deck = await page.getByTestId("menu-pile-count:deck").textContent();
  await page
    .getByTestId("game-menu")
    .getByRole("button", { name: "Close", exact: true })
    .click();
  return { faces, deck };
}

/**
 * P1's table once it has settled with all three cards of the refilled hand
 * face up. A bot's move may still arrive after the table settles, so this
 * waits for both together.
 */
async function settledTableAsSeen(page: Page) {
  let seen = await tableAsSeen(page);
  await expect(async () => {
    await waitForSettledTable(page);
    seen = await tableAsSeen(page);
    expect(seen.faces).toHaveLength(3);
  }).toPass({ timeout: 30000 });
  return seen;
}

test("a briscola game against the bot plays to the end offline", async ({
  page,
}) => {
  test.setTimeout(120000);
  const consoleMessages = trackConsoleMessages(page);
  const traffic = recordServerTraffic(page);
  await startOfflineBriscola(page);

  expect(await playCards(page, 25), "briscola ends within 20 plays").toBe(true);

  expect(traffic).toEqual([]);
  assertNoConsoleErrors(consoleMessages);
});

test("an offline game is kept on the device and resumes after a reload", async ({
  page,
}) => {
  test.setTimeout(120000);
  const consoleMessages = trackConsoleMessages(page);
  const traffic = recordServerTraffic(page);
  await startOfflineBriscola(page);
  expect(await playCards(page, 3)).toBe(false);
  const before = await settledTableAsSeen(page);
  const path = new URL(page.url()).pathname;

  await expect(page.getByTestId("game-menu")).toBeHidden();
  await waitForViewTransitions(page);
  await page.reload();
  expect(new URL(page.url()).pathname).toBe(path);
  await expect(
    page
      .getByTestId("pile:P1-hand")
      .locator('[data-testid^="card:"].cursor-pointer')
      .first()
  ).toBeVisible({ timeout: 30000 });
  expect(await settledTableAsSeen(page)).toEqual(before);

  expect(traffic).toEqual([]);
  assertNoConsoleErrors(consoleMessages);
});

test("leaving for Home keeps the game, and Continue returns to the seat", async ({
  page,
}) => {
  test.setTimeout(120000);
  const consoleMessages = trackConsoleMessages(page);
  await startOfflineBriscola(page);
  expect(await playCards(page, 2)).toBe(false);
  const before = await settledTableAsSeen(page);

  await exitGameViaMenu(page);
  const card = page.locator('[data-testid^="continue:"]').first();
  const picture = card.getByTestId("table-picture");
  await expect(picture).toBeVisible();
  await expect(
    picture.locator(".table-picture-mine img").first()
  ).toBeVisible();
  await card.click();

  await expect(
    page
      .getByTestId("pile:P1-hand")
      .locator('[data-testid^="card:"].cursor-pointer')
      .first()
  ).toBeVisible({ timeout: 30000 });
  await expect(page.getByTestId("fill-with-bots")).toHaveCount(0);
  expect(await settledTableAsSeen(page)).toEqual(before);

  assertNoConsoleErrors(consoleMessages);
});

import { test, expect, type Page } from "@playwright/test";
import {
  assertNoConsoleErrors,
  DEFAULT_SEED,
  exitGameViaMenu,
  joinTable,
  openFamilyTable,
  trackConsoleMessages,
  waitForSettledTable,
} from "./helpers";

// Tests: frontend/src/table/turnPrompt.ts

/** A seat's view of the table: its own hand, the trick and the result. */
function seatOf(page: Page, seatId: string) {
  const hand = page.getByTestId(`pile:${seatId}-hand`);
  return {
    page,
    seatId,
    hand,
    playable: hand.locator('[data-testid^="card:"].cursor-pointer'),
    winner: page.getByTestId("meta:winner"),
    bar: page.getByTestId("turn-bar"),
  };
}
type Seat = ReturnType<typeof seatOf>;

/** The faces this page shows in another seat's hand: none, while it is hidden. */
const facesIn = (page: Page, seatId: string) =>
  page
    .getByTestId(`pile:${seatId}-hand`)
    .locator('[data-testid^="card:"]:not([data-testid^="card:back:"])')
    .count();

/** Plays the seat's first playable card to the trick, as a finger would. */
async function playOne(seat: Seat) {
  const card = seat.hand.getByTestId(
    (await seat.playable.first().getAttribute("data-testid"))!
  );
  const corner = { position: { x: 8, y: 8 }, force: true };
  // A state arriving mid-play can clear the selection, so the whole play repeats.
  await expect(async () => {
    await waitForSettledTable(seat.page);
    if ((await card.getAttribute("data-selected")) !== "true") {
      await card.click({ ...corner, timeout: 2000 });
    }
    await expect(card).toHaveAttribute("data-selected", "true", {
      timeout: 1000,
    });
    await seat.page.getByTestId("pile:trick").click({ timeout: 2000 });
    await expect(card).toHaveCount(0, { timeout: 3000 });
  }).toPass({ timeout: 30000 });
}

/** The seat whose turn it is, once one of the two can play; null when over. */
async function seatToMove(seats: Seat[]): Promise<Seat | null> {
  let next: Seat | null = null;
  await expect
    .poll(
      async () => {
        for (const seat of seats) {
          if ((await seat.winner.textContent()) !== "") return "over";
          if ((await seat.playable.count()) > 0) {
            next = seat;
            return "turn";
          }
        }
        return "none";
      },
      { timeout: 30000 }
    )
    .not.toBe("none");
  return next;
}

test("two people play a Briscola game online to the end, each seeing only their own cards", async ({
  page,
  browser,
}) => {
  test.setTimeout(240000);
  const errors = trackConsoleMessages(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const gameId = await openFamilyTable(page, { seed: DEFAULT_SEED });

  const other = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const otherPage = await other.newPage();
  const otherErrors = trackConsoleMessages(otherPage);
  await joinTable(otherPage, gameId);
  await waitForSettledTable(page);
  await waitForSettledTable(otherPage);

  const seats = [seatOf(page, "P1"), seatOf(otherPage, "P2")];
  for (let plays = 0; plays < 60; plays += 1) {
    const seat = await seatToMove(seats);
    if (!seat) break;
    const waiter = seats.find((s) => s !== seat)!;
    // The one who waits is told whose turn it is, and sees no card of theirs.
    await expect(waiter.bar).toContainText("is playing");
    expect(await facesIn(waiter.page, seat.seatId)).toBe(0);
    expect(await facesIn(seat.page, waiter.seatId)).toBe(0);
    await playOne(seat);
  }

  // Both see the same result.
  for (const seat of seats) await expect(seat.winner).not.toHaveText("");
  expect(await seats[0].winner.textContent()).toBe(
    await seats[1].winner.textContent()
  );

  await other.close();
  assertNoConsoleErrors(errors);
  assertNoConsoleErrors(otherErrors);
});

test("on the turn of a player who left, the other is told a bot will play for them", async ({
  page,
  browser,
}) => {
  const errors = trackConsoleMessages(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const gameId = await openFamilyTable(page, { seed: DEFAULT_SEED });
  const other = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const otherPage = await other.newPage();
  await joinTable(otherPage, gameId);
  await waitForSettledTable(page);

  // Whoever leads, the turn reaches P2 once P1 has played, if not already.
  await exitGameViaMenu(otherPage);
  const me = seatOf(page, "P1");
  const away = / is away; a bot plays for them in a minute/;
  await expect
    .poll(
      async () =>
        (await me.playable.count()) > 0 ||
        away.test((await me.bar.textContent()) ?? ""),
      { timeout: 30000 }
    )
    .toBe(true);
  if ((await me.playable.count()) > 0) await playOne(me);
  await expect(me.bar).toContainText(away);

  // Back at the table, it is their turn again, and the bar says they play.
  await otherPage.getByTestId(`continue:${gameId}`).click();
  await expect(otherPage.getByTestId("game-table")).toBeVisible();
  await expect(me.bar).toContainText("is playing");
  await expect(me.bar).not.toContainText("away");

  await other.close();
  assertNoConsoleErrors(errors);
});

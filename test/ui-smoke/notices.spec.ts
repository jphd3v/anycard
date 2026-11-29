import { test, expect, type Page } from "@playwright/test";
import { waitForSettledTable, playWithBots } from "./helpers";
import { openSavedGame, playedGame } from "./savedTable";

// Tests: frontend/src/components/TurnBar.tsx

declare global {
  interface Window {
    /** The page's engine worker, kept by `openCanasta`. */
    engine?: Worker;
  }
}

test.use({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  reducedMotion: "reduce",
});

/**
 * Opens the saved Canasta game with its engine worker in reach, so a test can
 * send a move the table itself never offers.
 */
async function openCanasta(page: Page) {
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    Object.defineProperty(Worker.prototype, "postMessage", {
      configurable: true,
      writable: true,
      value(this: Worker, ...args: unknown[]) {
        window.engine = this;
        return Reflect.apply(post, this, args);
      },
    });
  });
  await openSavedGame(page, await playedGame("canasta", 100));
  await waitForSettledTable(page);
}

/** Discards before drawing, which the rules refuse with a notice. */
async function sendRefusedMove(page: Page) {
  const cardId = Number(
    (await page
      .getByTestId("pile:S-hand")
      .locator('[data-testid^="card:"]')
      .first()
      .getAttribute("data-testid"))!.slice("card:".length)
  );
  await page.evaluate((card) => {
    const gameId = window.location.pathname.split("/").pop()!;
    window.engine!.postMessage({
      kind: "send",
      name: "game:intent",
      args: [
        {
          type: "move",
          gameId,
          playerId: "S",
          fromPileId: "S-hand",
          toPileId: "discard",
          cardId: card,
        },
      ],
    });
  }, cardId);
}

test("a notice closes as soon as a move is made", async ({ page }) => {
  await openCanasta(page);
  await sendRefusedMove(page);
  const notice = page.locator(".turn-notices").getByTestId("error-message");
  await expect(notice).toBeVisible();

  // Drawing from the stock is a move: the notice goes well before its time.
  await page
    .getByTestId("pile-top:deck")
    .locator('[data-testid^="card:"]')
    .dispatchEvent("click");
  await page.getByTestId("pile:S-hand").dispatchEvent("click");
  await expect(notice).toHaveCount(0, { timeout: 3000 });
});

test("a notice closes by itself after a while", async ({ page }) => {
  await openCanasta(page);
  await sendRefusedMove(page);
  const notice = page.locator(".turn-notices").getByTestId("error-message");
  await expect(notice).toBeVisible();
  await expect(notice).toHaveCount(0, { timeout: 9000 });
});

test.describe("with motion", () => {
  test.use({ reducedMotion: "no-preference" });

  test("a gold button in the bar stays gold under a finger or pointer", async ({
    page,
  }) => {
    // Next round's tap leaves the pointer where Skip then appears.
    await page.goto("/?offline=1");
    await page.getByTestId("game-tile:gin-rummy").click();
    await playWithBots(page);
    const skip = page.getByRole("button", { name: "Skip dealing" });
    await skip.hover();
    const background = await skip.evaluate(
      (el) => getComputedStyle(el).backgroundColor
    );
    const gold = await skip.evaluate((el) =>
      getComputedStyle(el).getPropertyValue("--turn-gold").trim()
    );
    expect(gold).not.toBe("");
    const probe = await page.evaluate((color) => {
      const el = document.createElement("div");
      el.style.backgroundColor = color;
      document.body.append(el);
      const value = getComputedStyle(el).backgroundColor;
      el.remove();
      return value;
    }, gold);
    expect(background, "Skip keeps its gold").toBe(probe);
  });
});

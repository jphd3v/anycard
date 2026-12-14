import fs from "node:fs";
import { SavedGameSchema } from "../../shared/schemas";
import { openSavedGame } from "./savedTable";
import { playWithBots, waitForSettledTable } from "./helpers";
import { test, expect } from "@playwright/test";

// Tests: frontend/src/presenter/viewPresenter.ts,
// frontend/src/components/RoleTable.tsx, frontend/src/components/GameRoot.tsx

declare global {
  interface Window {
    curledEnds: string[];
    /** Cards that flew from nowhere or to nowhere; transitions started and done. */
    dealWatch?: {
      lost: string[];
      flights: number;
      started: number;
      settled: number;
    };
  }
}

for (const reducedMotion of ["no-preference", "reduce"] as const) {
  test(`only turning cards flex, respecting motion preference ${reducedMotion}`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion });
    await page.goto("/?offline=1");
    await page.evaluate(() => {
      window.curledEnds = [];
      document.addEventListener("animationstart", (event) => {
        if (
          event.animationName === "card-curl" &&
          event.target instanceof Element
        ) {
          window.curledEnds.push(event.target.className);
        }
      });
    });
    await page.getByTestId("game-tile:briscola").click();
    await playWithBots(page);
    await expect(
      page.getByTestId("pile:P1-hand").locator(".is-face-up")
    ).toHaveCount(3);
    await waitForSettledTable(page);
    const ends = await page.evaluate(() => window.curledEnds);
    if (reducedMotion === "reduce") {
      expect(ends).toEqual([]);
    } else {
      expect(ends).toContain("card-tip");
      expect(ends).toContain("card-foot");
    }
    await expect(page.locator(".card-tip, .card-foot")).toHaveCount(0);
  });
}

const games = fs
  .readdirSync("rules", { withFileTypes: true })
  .filter(
    (entry) =>
      entry.isDirectory() && fs.existsSync(`rules/${entry.name}/meta.json`)
  )
  .map((entry) => entry.name)
  .sort();

/**
 * Watches every view transition: a card named in the old snapshot but not
 * the new one has nowhere to fly and only fades where it began (dealt cards
 * flashing by the menu button), and one only in the new appears from
 * nowhere. Either means a card's move is not seen. A transition that a newer
 * one skips never animates, so it is counted as done without a check.
 */
function watchCardFlights() {
  const watch = { lost: [] as string[], flights: 0, started: 0, settled: 0 };
  window.dealWatch = watch;
  const start = document.startViewTransition?.bind(document);
  if (!start) return;
  const named = () =>
    new Set(
      [...document.querySelectorAll("*")]
        .map((el) => getComputedStyle(el).viewTransitionName)
        .filter((name) => name.startsWith("card-"))
    );
  document.startViewTransition = ((update: () => void) => {
    const before = named();
    watch.flights += before.size;
    const transition = start(update);
    watch.started += 1;
    transition.ready
      .then(() => {
        const after = named();
        for (const name of before) {
          if (!after.has(name)) watch.lost.push(`${name} flies to nowhere`);
        }
        for (const name of after) {
          if (!before.has(name)) watch.lost.push(`${name} comes from nowhere`);
        }
      })
      .catch(() => {})
      .finally(() => {
        watch.settled += 1;
      });
    return transition;
  }) as typeof document.startViewTransition;
}

for (const size of [
  { name: "phone", width: 390, height: 844, mobile: true },
  { name: "laptop", width: 1440, height: 900, mobile: false },
]) {
  test.describe(size.name, () => {
    test.use({
      viewport: { width: size.width, height: size.height },
      isMobile: size.mobile,
      hasTouch: size.mobile,
    });

    for (const rulesId of games) {
      test(`${rulesId}: every dealt card flies to where it lands`, async ({
        page,
      }) => {
        await page.addInitScript(watchCardFlights);
        await page.goto("/?offline=1");
        await page.getByTestId(`game-tile:${rulesId}`).click();
        await playWithBots(page);
        await page.waitForFunction(
          () => {
            const watch = window.dealWatch;
            return (
              !!watch && watch.started >= 4 && watch.settled === watch.started
            );
          },
          undefined,
          { timeout: 20000 }
        );
        expect(await page.evaluate(() => window.dealWatch!.lost)).toEqual([]);
      });
    }
  });
}

test("a saved Skip deals preference applies when reopening a table between rounds", async ({
  page,
}) => {
  const fixture = JSON.parse(
    fs.readFileSync(
      "test/fixtures/saves/gin-rummy/FIXTURE-gin-rummy-1.json",
      "utf8"
    )
  );
  const save = SavedGameSchema.parse(fixture.save);
  const nextDeal = save.moves.findIndex(
    (move, index) =>
      index > 0 && move.type === "action" && move.action === "start-game"
  );
  expect(nextDeal).toBeGreaterThan(0);
  await page.addInitScript(() => localStorage.setItem("skip-deals", "true"));
  await page.addInitScript(watchCardFlights);
  await openSavedGame(
    page,
    { ...save, bots: [], moves: save.moves.slice(0, nextDeal) },
    "game-table"
  );
  await waitForSettledTable(page);
  const flights = await page.evaluate(() => window.dealWatch!.flights);
  await page.getByTestId("next-round").click();
  await expect(
    page.getByTestId("pile:deck").locator('[data-testid^="card:"]')
  ).toHaveCount(31);
  await waitForSettledTable(page);
  expect(await page.evaluate(() => window.dealWatch!.flights)).toBe(flights);
});

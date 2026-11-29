import { readFileSync } from "node:fs";
import { test, expect } from "@playwright/test";
import type { ClientIntent } from "../../shared/schemas.js";
import { openSavedGame } from "./savedTable";
import { waitForSettledTable } from "./helpers";

// Tests: backend/src/rules/impl/kasino.ts

test("one next-round action leads directly to the next deal", async ({
  page,
}) => {
  const { loadAndValidateGameConfig } =
    await import("../../backend/src/game-config.js");
  const state = await import("../../backend/src/state.js");
  const { replayMoves } =
    await import("../../backend/src/session/intent-pipeline.js");
  const { savedGameOf } =
    await import("../../backend/src/session/saved-games.js");
  const scenario = JSON.parse(
    readFileSync(
      "test/integration/scenarios/kasino/kasino-ready-after-hand.json",
      "utf8"
    )
  ) as { seed: string; intents: ClientIntent[] };
  const gameId = "kasino-round-ui";
  state.initGame({
    ...loadAndValidateGameConfig("kasino", scenario.seed),
    gameId,
  });
  state.setSeatBot(gameId, "P2", true);
  const result = await replayMoves(
    gameId,
    scenario.intents.map((intent) => ({ ...intent, gameId }))
  );
  expect(result.refused).toBeUndefined();
  const save = savedGameOf(gameId)!;
  state.closeGame(gameId);
  await page.setViewportSize({ width: 390, height: 844 });
  await openSavedGame(page, save);
  await waitForSettledTable(page);
  await expect(page.getByTestId("next-round")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Ready", exact: true })
  ).toHaveCount(0);
  await page.getByTestId("next-round").click();
  await expect(page.getByTestId("next-round")).toHaveCount(0);
  await expect(
    page.getByTestId("pile:P1-hand").locator('[data-testid^="card:"]')
  ).toHaveCount(4, { timeout: 30000 });
});

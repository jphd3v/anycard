import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent, GameEvent, GameState } from "../shared/schemas.js";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { legalIntentsForPlayer, stepIntent } =
  await import("./integration/runner/validate.js");
const { scoreIntents } = await import("../backend/src/ai/simulation-bot.js");
const { AI_BUDGET } = await import("../backend/src/ai/ai-turn.js");

configureGameData(fsGameData);

const HIGH_CARD_POINTS: Record<string, number> = { A: 4, K: 3, Q: 2, J: 1 };

async function botAuction(seed: string) {
  let state: GameState = {
    ...loadAndValidateGameConfig("bridge", seed),
    gameId: seed,
  };
  const events: GameEvent[] = [];
  const apply = async (intent: ClientIntent) => {
    const result = await stepIntent(state, events, intent);
    assert.ok(result.valid, JSON.stringify(intent));
    events.push(...result.engineEvents);
    state = result.state;
  };
  await apply(legalIntentsForPlayer(state, events, state.players[0].id)[0]);
  const points = (seat: string) =>
    state.piles[`${seat}-hand`].cardIds.reduce(
      (sum, id) => sum + (HIGH_CARD_POINTS[state.cards[id].rank] ?? 0),
      0
    );
  const sidePoints = {
    NS: points("N") + points("S"),
    EW: points("E") + points("W"),
  };
  const phase = () => (state.rulesState as { phase: string }).phase;
  for (let call = 0; phase() === "bidding" && call < 60; call += 1) {
    const seat = state.currentPlayer!;
    const intents = legalIntentsForPlayer(state, events, seat);
    const scores = await scoreIntents({
      state,
      events,
      seat,
      intents,
      seed: `${seed}:${call}`,
      budget: AI_BUDGET,
    });
    const best = Math.max(...scores.map((scored) => scored.score));
    await apply(scores.find((scored) => scored.score === best)!.intent);
  }
  const { contract } = state.rulesState as {
    contract: {
      level: number;
      declarerSide: "NS" | "EW";
      redoubled: boolean;
    } | null;
  };
  return { contract, sidePoints, ended: phase() !== "bidding" };
}

/**
 * Bots once bid every level up to 7NT and redoubled. They bid with a
 * modest system now, so a contract stays within what the pair's points
 * support.
 */
test("bridge: bots' auctions end in contracts their points support", async () => {
  for (let deal = 0; deal < 8; deal += 1) {
    const { contract, sidePoints, ended } = await botAuction(
      `BRIDGE-BOT-${deal}`
    );
    assert.ok(ended, `deal ${deal}: the auction ends`);
    if (!contract) continue;
    const points = sidePoints[contract.declarerSide];
    assert.ok(!contract.redoubled, `deal ${deal}: no redouble`);
    assert.ok(
      contract.level <= 2 || points >= 20,
      `deal ${deal}: level ${contract.level} on ${points} points`
    );
    assert.ok(
      contract.level <= 5 || points >= 33,
      `deal ${deal}: slam on ${points} points`
    );
  }
});

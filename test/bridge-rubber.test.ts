import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent, GameEvent, GameState } from "../shared/schemas.js";
import { english } from "../shared/phrase.js";
import { configureGameData } from "../backend/src/game-data.js";
import { fsGameData } from "../backend/src/game-data-fs.js";
import { loadAndValidateGameConfig } from "../backend/src/game-config.js";
import { bridgePlugin } from "../backend/src/rules/impl/bridge.js";
import {
  legalIntentsForPlayer,
  stepIntent,
} from "./integration/runner/validate.js";

configureGameData(fsGameData);

const SEATS = ["N", "E", "S", "W"];

/**
 * Deals one hand from `seed` on top of the `carried` rubber standing, runs
 * the scripted auction (calls in turn from dealer N) and plays the first
 * legal card each turn until the hand ends.
 */
export async function playHand(
  seed: string,
  carried: Record<string, unknown>,
  calls: string[]
) {
  const loaded = loadAndValidateGameConfig("bridge", seed);
  let state: GameState = {
    ...loaded,
    gameId: seed,
    rulesState: { ...(loaded.rulesState as object), ...carried },
  };
  const initial = state;
  const events: GameEvent[] = [];
  const apply = async (intent: ClientIntent) => {
    const result = await stepIntent(state, events, intent);
    assert.ok(result.valid, JSON.stringify(intent));
    events.push(...result.engineEvents);
    state = result.state;
  };
  const action = (playerId: string, name: string): ClientIntent => ({
    type: "action",
    gameId: state.gameId,
    playerId,
    action: name,
  });
  await apply(action("N", "start-game"));
  for (const [i, call] of calls.entries()) {
    await apply(action(SEATS[i % 4], call));
  }
  for (let i = 0; i < 4; i++) {
    await apply(action(state.currentPlayer!, "ready"));
  }
  while (
    (state.rulesState as { hasDealt: boolean }).hasDealt &&
    (state.rulesState as { currentTrickNumber: number }).currentTrickNumber <=
      13
  ) {
    const player = state.currentPlayer!;
    const move = legalIntentsForPlayer(state, events, player).find(
      (intent) => intent.type === "move"
    );
    assert.ok(move, `no card to play for ${player}`);
    await apply(move);
  }
  const log =
    bridgePlugin.ruleModule.formatGameLog?.(initial, events, []) ?? [];
  return {
    state,
    rules: state.rulesState as Record<string, unknown>,
    log: log.map((entry) => english(entry.message)),
  };
}

const CONTRACT_3C = ["3C", "pass", "pass", "pass"];

test("A game that wins the rubber 2-1 ends it with the 500 bonus and logs the deciding hand", async () => {
  // Seed RUBBER-1 with clubs trump: North-South take 9 tricks.
  const { state, rules, log } = await playHand(
    "RUBBER-1",
    { gamesNS: 1, gamesEW: 1, belowNS: 40, belowEW: 70 },
    CONTRACT_3C
  );
  assert.equal(state.winner, "NS");
  assert.equal(state.currentPlayer, null);
  assert.equal(rules.tricksNS, 9);
  assert.equal(rules.gamesNS, 2);
  assert.equal(rules.gamesEW, 1);
  assert.equal(rules.belowNS, 0, "the game clears both partscores");
  assert.equal(rules.belowEW, 0);
  assert.equal(rules.aboveNS, 500);
  assert.equal(rules.rubberFinished, true);
  assert.equal(english(rules.result as never), "NS wins the rubber");
  assert.ok(
    log.includes("Hand 1: N bid 3♣️ and took 9 of 13 tricks. Contract made."),
    log.join("\n")
  );
});

test("A side that wins both games takes the 700 rubber bonus", async () => {
  const { state, rules } = await playHand(
    "RUBBER-1",
    { gamesNS: 1, gamesEW: 0, belowNS: 40 },
    CONTRACT_3C
  );
  assert.equal(state.winner, "NS");
  assert.equal(rules.aboveNS, 700);
  assert.equal(rules.gamesEW, 0);
});

test("A partscore short of 100 leaves the rubber going to the next deal", async () => {
  const { state, rules } = await playHand("RUBBER-1", {}, CONTRACT_3C);
  assert.equal(state.winner, null);
  assert.equal(rules.belowNS, 60);
  assert.equal(rules.gamesNS, 0);
  assert.equal(rules.dealNumber, 2);
  assert.equal(rules.dealerSeat, "E");
  assert.equal(state.currentPlayer, "E");
});

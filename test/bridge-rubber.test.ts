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
    {
      gamesNS: 1,
      gamesEW: 1,
      belowNS: 40,
      belowEW: 70,
      belowTotalNS: 40,
      belowTotalEW: 70,
    },
    CONTRACT_3C
  );
  assert.equal(state.winner, "NS");
  assert.equal(state.currentPlayer, null);
  assert.equal(rules.tricksNS, 9);
  assert.equal(rules.gamesNS, 2);
  assert.equal(rules.gamesEW, 1);
  assert.equal(rules.belowNS, 0, "a new game starts from zero");
  assert.equal(rules.belowEW, 0);
  assert.equal(rules.belowTotalNS, 100, "the partscores stay in the totals");
  assert.equal(rules.belowTotalEW, 70);
  assert.equal(rules.aboveNS, 500);
  assert.equal(rules.rubberFinished, true);
  assert.equal(english(rules.result as never), "NS wins by 600 points to 70.");
  assert.ok(
    log.includes("Hand 1: N bid 3♣️ and took 9 of 13 tricks. Contract made."),
    log.join("\n")
  );
  assert.ok(log.includes("NS wins by 600 points to 70."), log.join("\n"));
});

test("The side that won two games loses the rubber when the other side's total is higher", async () => {
  const { state, rules, log } = await playHand(
    "RUBBER-1",
    {
      gamesNS: 1,
      gamesEW: 1,
      belowNS: 40,
      belowTotalNS: 140,
      aboveEW: 1000,
      belowTotalEW: 100,
    },
    CONTRACT_3C
  );
  assert.equal(rules.gamesNS, 2);
  assert.equal(rules.rubberFinished, true);
  assert.equal(state.winner, "EW");
  assert.equal(state.currentPlayer, null);
  assert.ok(log.includes("EW wins by 1100 points to 700."), log.join("\n"));
});

test("Level totals at the end of the rubber are a tie", async () => {
  const { state } = await playHand(
    "RUBBER-1",
    {
      gamesNS: 1,
      gamesEW: 1,
      belowNS: 40,
      belowTotalNS: 140,
      aboveEW: 600,
      belowTotalEW: 100,
    },
    CONTRACT_3C
  );
  assert.equal(state.winner, null);
  assert.deepEqual(state.outcome, { kind: "tie" });
  assert.equal(state.currentPlayer, null);
});

test("The hands as dealt decide honours, scored for whichever side holds them", async () => {
  // Seed HONOURS-8 deals East four of the five top clubs.
  const { rules, log } = await playHand("HONOURS-8", {}, CONTRACT_3C);
  assert.deepEqual((rules.contract as { honours: unknown }).honours, {
    seat: "E",
    points: 100,
  });
  const tricksNS = rules.tricksNS as number;
  const undertricks = Math.max(0, 9 - tricksNS) * 50;
  assert.equal(rules.aboveEW, 100 + undertricks);
  assert.ok(
    log.some((line) => line.endsWith(" E held honours worth 100.")),
    log.join("\n")
  );

  const noTrumps = await playHand("HONOURS-34", {}, [
    "1NT",
    "pass",
    "pass",
    "pass",
  ]);
  assert.deepEqual((noTrumps.rules.contract as { honours: unknown }).honours, {
    seat: "S",
    points: 150,
  });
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

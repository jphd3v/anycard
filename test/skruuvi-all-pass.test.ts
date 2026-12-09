import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent, GameEvent, GameState } from "../shared/schemas.js";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { legalIntentsForPlayer } = await import("../backend/src/rule-engine.js");
const { stepIntent } = await import("./integration/runner/validate.js");

configureGameData(fsGameData);

const SEATS = ["N", "E", "S", "W"];
const phaseOf = (state: GameState) =>
  (state.rulesState as { phase: string }).phase;

/**
 * Plays deal `deal` with every first call a pass, through the all-pass
 * exchange, and returns the hand sizes when trick play starts.
 */
async function handsAfterAllPassExchange(
  deal: number
): Promise<Record<string, number>> {
  let state: GameState = {
    ...loadAndValidateGameConfig("skruuvi", `ALL-PASS-${deal}`),
    gameId: "all-pass",
  };
  state = {
    ...state,
    rulesState: { ...(state.rulesState as object), dealNumber: deal - 1 },
  };
  const events: GameEvent[] = [];
  const play = async (intent: ClientIntent) => {
    const stepped = await stepIntent(state, events, {
      ...intent,
      gameId: state.gameId,
    } as ClientIntent);
    assert.ok(stepped.valid, `${JSON.stringify(intent)} is accepted`);
    events.push(...stepped.engineEvents);
    state = stepped.state;
  };
  await play({
    type: "action",
    gameId: state.gameId,
    playerId: "N",
    action: "start-game",
  });
  for (let step = 0; step < 100 && phaseOf(state) !== "play"; step += 1) {
    const seats = state.currentPlayer ? [state.currentPlayer] : SEATS;
    const intents = seats.flatMap((seat) =>
      legalIntentsForPlayer(state, events, seat)
    );
    assert.ok(intents.length > 0, `a seat can move in ${phaseOf(state)}`);
    const pass = intents.find(
      (intent) => intent.type === "action" && intent.action === "pass"
    );
    await play(pass ?? intents[0]);
  }
  assert.equal(phaseOf(state), "play", "trick play starts");
  return Object.fromEntries(
    SEATS.map((seat) => [seat, state.piles[`${seat}-hand`].cardIds.length])
  );
}

// Partners sit opposite in deals 1-8 and next to each other later; the
// exchange gives every player one card to their partner either way.
for (const deal of [1, 9, 17]) {
  test(`Skruuvi deal ${deal}: after an all-pass exchange every hand holds 13 cards`, async () => {
    assert.deepEqual(await handsAfterAllPassExchange(deal), {
      N: 13,
      E: 13,
      S: 13,
      W: 13,
    });
  });
}

/**
 * Plays seeded random moves until the first defender may double, then sets
 * the main players as extended bidding leaves them when the bidder's partner
 * outbids them and declares.
 */
async function doublingAfterPartnerDeclares() {
  const { createRandom, stringToSeed } =
    await import("../backend/src/util/random.js");
  const random = createRandom(stringToSeed("SKRUUVI-DOUBLING"));
  let state: GameState = {
    ...loadAndValidateGameConfig("skruuvi", "SKRUUVI-DOUBLING"),
    gameId: "doubling",
  };
  const events: GameEvent[] = [];
  for (let step = 0; step < 2000; step += 1) {
    if (phaseOf(state) === "doubling-def-left") break;
    const seats = state.currentPlayer ? [state.currentPlayer] : SEATS;
    const intents = seats.flatMap((seat) =>
      legalIntentsForPlayer(state, events, seat)
    );
    const intent = intents[Math.floor(random() * intents.length)];
    const stepped = await stepIntent(state, events, {
      ...intent,
      gameId: state.gameId,
    } as ClientIntent);
    assert.ok(stepped.valid);
    events.push(...stepped.engineEvents);
    state = stepped.state;
  }
  assert.equal(phaseOf(state), "doubling-def-left", "a doubling phase");
  const rs = state.rulesState as {
    contract: { declarer: string };
    mainPlayers: { bidder: string; partner: string } | null;
  };
  const declarer = rs.contract.declarer;
  const declarerPartner = SEATS[(SEATS.indexOf(declarer) + 2) % 4];
  state = {
    ...state,
    rulesState: {
      ...rs,
      mainPlayers: { bidder: declarerPartner, partner: declarer },
    },
  };
  return { state, events, declarer, declarerPartner };
}

test("Skruuvi: when the partner declares after extended bidding, only defenders may double", async () => {
  const { state, events, declarer, declarerPartner } =
    await doublingAfterPartnerDeclares();
  const firstDefender = state.currentPlayer!;
  assert.notEqual(firstDefender, declarer);
  assert.notEqual(firstDefender, declarerPartner);
  const passed = await stepIntent(state, events, {
    type: "action",
    gameId: state.gameId,
    playerId: firstDefender,
    action: "pass",
  });
  assert.ok(passed.valid);
  const next = passed.state.currentPlayer;
  assert.ok(
    next !== declarer && next !== declarerPartner,
    `the second chance to double goes to a defender, not ${next}`
  );
});

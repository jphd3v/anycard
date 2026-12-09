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

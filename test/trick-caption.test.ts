import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent, GameEvent, GameState } from "../shared/schemas.js";
import { english } from "../shared/phrase.js";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { legalIntentsForPlayer, stepIntent } =
  await import("./integration/runner/validate.js");

configureGameData(fsGameData);

const isPass = (intent: ClientIntent) =>
  intent.type === "action" && /pass/i.test(intent.action);

/**
 * In a four-seat trick game the trick names, under its cards, who played
 * each one in order, with a place for each seat still to play ("S-W--"),
 * and the names go when the trick is taken.
 */
for (const [rulesId, trickPileId] of [
  ["bridge", "trick"],
  ["joker", "trick"],
  ["marjapussi", "trick"],
  ["skruuvi", "table"],
] as const) {
  test(`${rulesId}: the trick names who played its cards`, async () => {
    let state: GameState = {
      ...loadAndValidateGameConfig(rulesId, `${rulesId}-trick-caption`),
      gameId: "caption",
    };
    const events: GameEvent[] = [];
    const caption = () => state.pileProperties?.[trickPileId]?.caption;
    const played: string[] = [];
    let tricksTaken = 0;

    for (let moves = 0; moves < 400 && tricksTaken < 2; moves += 1) {
      const player = state.currentPlayer ?? state.players[0].id;
      const legal = legalIntentsForPlayer(state, events, player);
      const intent = legal.find((i) => !isPass(i)) ?? legal[0];
      assert.ok(intent, "a move is legal");
      const result = await stepIntent(state, events, intent);
      assert.ok(result.valid, JSON.stringify(intent));
      events.push(...result.engineEvents);
      state = result.state;

      if (intent.type !== "move" || intent.toPileId !== trickPileId) continue;
      if (state.piles[trickPileId].cardIds.length > 0) {
        // The seat whose card it is: Bridge's declarer plays for dummy.
        played.push(state.piles[intent.fromPileId].ownerId ?? intent.playerId);
        const places = [...played];
        while (places.length < 4) places.push("");
        assert.equal(english(caption()!), places.join("-"));
      } else {
        assert.equal(caption(), undefined, "taken with its names");
        played.length = 0;
        tricksTaken += 1;
      }
    }
    assert.equal(tricksTaken, 2, "two tricks were played");
  });
}

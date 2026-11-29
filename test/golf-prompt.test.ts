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
const { golfRules } = await import("../backend/src/rules/impl/golf.js");

configureGameData(fsGameData);

/** Golf words each step of a turn for the player whose turn it is. */
test("golf says what each step of a turn is", async () => {
  let state: GameState = {
    ...loadAndValidateGameConfig("golf", "GOLF-PROMPT"),
    gameId: "golf",
  };
  const events: GameEvent[] = [];
  const play = async (intent: ClientIntent) => {
    const result = await stepIntent(state, events, intent);
    assert.ok(result.valid, JSON.stringify(intent));
    events.push(...result.engineEvents);
    state = result.state;
  };
  const prompt = () => {
    const text = golfRules.deriveTurnPromptForView!(
      state,
      state.currentPlayer!
    );
    return text === null ? null : english(text);
  };
  const legal = () =>
    legalIntentsForPlayer(state, events, state.currentPlayer!);

  await play(legal()[0]); // start-game
  assert.match(prompt()!, /remember your two face-up cards, then press Ready/);
  while (legal().some((i) => i.type === "action" && i.action === "ready")) {
    await play(legal().find((i) => i.type === "action")!);
  }
  assert.equal(
    prompt(),
    "take a card from the stock or discard pile, or knock"
  );
  await play(
    legal().find((i) => i.type === "move" && i.fromPileId === "deck")!
  );
  assert.equal(prompt(), "swap it into your four cards, or discard it");
});

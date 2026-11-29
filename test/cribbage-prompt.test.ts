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
const { cribbageRuleModule } =
  await import("../backend/src/rules/impl/cribbage.js");

configureGameData(fsGameData);

/** The discard is two cards: the line counts them off. */
test("cribbage says which of the two crib cards is due", async () => {
  let state: GameState = {
    ...loadAndValidateGameConfig("cribbage", "CRIBBAGE-PROMPT"),
    gameId: "cribbage",
  };
  const events: GameEvent[] = [];
  const play = async (intent: ClientIntent) => {
    const result = await stepIntent(state, events, intent);
    assert.ok(result.valid, JSON.stringify(intent));
    events.push(...result.engineEvents);
    state = result.state;
  };
  const prompt = () =>
    english(
      cribbageRuleModule.deriveTurnPromptForView!(state, state.currentPlayer!)!
    );
  const discard = () =>
    play(
      legalIntentsForPlayer(state, events, state.currentPlayer!).find(
        (intent) => intent.type === "move"
      )!
    );

  await play(legalIntentsForPlayer(state, events, state.players[0]!.id)[0]!);
  assert.equal(prompt(), "play the first of your two cards to the crib");
  await discard();
  assert.equal(prompt(), "play your second card to the crib");
  await discard();
  assert.equal(prompt(), "play the first of your two cards to the crib");
});

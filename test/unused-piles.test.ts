import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent, GameEvent, GameState } from "../shared/schemas.js";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { legalIntentsForPlayer, stepIntent } =
  await import("./integration/runner/validate.js");
const { markUnused } = await import("../backend/src/rules/util/piles.js");

configureGameData(fsGameData);

test("markUnused sets and clears the flag and keeps every other property", () => {
  const held = {
    pileProperties: {
      trick: { caption: "W-N" },
      deck: { label: "Talon" },
    },
  };
  const set = markUnused(held, ["deck", "trump"], true);
  assert.deepEqual(set, {
    type: "set-pile-properties",
    properties: {
      trick: { caption: "W-N" },
      deck: { label: "Talon", unused: true },
      trump: { unused: true },
    },
  });
  const cleared = markUnused(
    {
      pileProperties: set.type === "set-pile-properties" ? set.properties : {},
    },
    ["deck", "trump"],
    false
  );
  assert.deepEqual(cleared, {
    type: "set-pile-properties",
    properties: { trick: { caption: "W-N" }, deck: { label: "Talon" } },
  });
});

const isPass = (intent: ClientIntent) =>
  intent.type === "action" && /pass/i.test(intent.action);

/**
 * Plays first legal moves until `pileId`, dealt cards, is empty, and returns
 * the state then and whether the pile was marked unused before that.
 */
async function playUntilEmpty(rulesId: string, pileId: string) {
  let state: GameState = {
    ...loadAndValidateGameConfig(rulesId, `${rulesId}-unused`),
    gameId: "unused",
  };
  const events: GameEvent[] = [];
  let filled = false;
  let markedEarly = false;
  for (let made = 0; made < 2000; made += 1) {
    const size = state.piles[pileId].cardIds.length;
    if (size > 0) filled = true;
    if (state.pileProperties?.[pileId]?.unused && size > 0) markedEarly = true;
    if (filled && size === 0) return { state, markedEarly };
    const seat =
      [state.currentPlayer, ...state.players.map((p) => p.id)].find(
        (id) => id && legalIntentsForPlayer(state, events, id).length > 0
      ) ?? null;
    assert.ok(seat, `${rulesId}: no seat can move`);
    const intents = legalIntentsForPlayer(state, events, seat);
    const intent = intents.find((i) => !isPass(i)) ?? intents[0];
    const result = await stepIntent(state, events, intent);
    assert.ok(result.valid, JSON.stringify(intent));
    events.push(...result.engineEvents);
    state = result.state;
  }
  throw new Error(`${rulesId}: ${pileId} never emptied`);
}

for (const [rulesId, pileId] of [
  ["briscola", "briscola"],
  ["durak", "trump-card"],
  ["shithead", "deck"],
] as const) {
  test(`${rulesId}: ${pileId} is unused once it is drawn out for the rest of the deal`, async () => {
    const { state, markedEarly } = await playUntilEmpty(rulesId, pileId);
    assert.equal(state.pileProperties?.[pileId]?.unused, true);
    assert.equal(markedEarly, false, "not while it still holds cards");
  });
}

import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent, GameEvent, GameState } from "../shared/schemas.js";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { legalIntentsForPlayer } = await import("../backend/src/rule-engine.js");
const { stepIntent } = await import("./integration/runner/validate.js");
const { createRandom, stringToSeed } =
  await import("../backend/src/util/random.js");

configureGameData(fsGameData);

const SEATS = ["N", "E", "S", "W"];

interface Rs {
  phase: string;
  mode: string;
  dealNumber: number;
  contract: { doubledBy: string | null } & Record<string, unknown>;
  round: { trickNumber: number; currentTrick: unknown[] } & Record<
    string,
    unknown
  >;
  exchange: { partnerSignalSuit: Record<string, string | null> } & Record<
    string,
    unknown
  >;
  penalties: Record<string, number>;
}

/** Plays seeded random moves of deal 1 until its first trick is led. */
async function firstLeadOfDealOne() {
  const random = createRandom(stringToSeed("SKRUUVI-SIGNAL-LEAD"));
  let state: GameState = {
    ...loadAndValidateGameConfig("skruuvi", "SKRUUVI-SIGNAL-LEAD"),
    gameId: "signal-lead",
  };
  const events: GameEvent[] = [];
  for (let step = 0; step < 500; step += 1) {
    const rs = state.rulesState as Rs;
    if (rs.phase === "play") break;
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
  const rs = state.rulesState as Rs;
  assert.equal(rs.phase, "play");
  assert.equal(rs.dealNumber, 1, "deal 1, partners sit opposite");
  assert.equal(rs.round.currentTrick.length, 0);
  return { state, events };
}

/**
 * Sets the leader's partner as the doubler, with a signal in a suit the
 * leader holds, at trick `trickNumber`, then leads a card of another suit
 * (or of the signal suit) and returns the leader's penalty points.
 */
async function leadAfterSignal(trickNumber: number, followSignal: boolean) {
  const { state: base, events } = await firstLeadOfDealOne();
  const leader = base.currentPlayer!;
  const partner = SEATS[(SEATS.indexOf(leader) + 2) % 4];
  const hand = base.piles[`${leader}-hand`].cardIds.map((id) => ({
    id,
    suit: base.cards[id].suit,
  }));
  const signalSuit = hand[0].suit;
  const card = hand.find((c) =>
    followSignal ? c.suit === signalSuit : c.suit !== signalSuit
  );
  assert.ok(card, "the leader holds a card to lead");
  const rs = base.rulesState as Rs;
  const state: GameState = {
    ...base,
    rulesState: {
      ...rs,
      contract: { ...rs.contract, doubledBy: partner },
      round: { ...rs.round, trickNumber },
      exchange: {
        ...rs.exchange,
        partnerSignalSuit: {
          ...rs.exchange.partnerSignalSuit,
          [leader]: signalSuit,
        },
      },
    },
  };
  const before = rs.penalties[leader] ?? 0;
  const stepped = await stepIntent(state, events, {
    type: "move",
    gameId: state.gameId,
    playerId: leader,
    fromPileId: `${leader}-hand`,
    toPileId: "table",
    cardId: card.id,
  });
  assert.ok(stepped.valid, "the lead is accepted");
  return ((stepped.state.rulesState as Rs).penalties[leader] ?? 0) - before;
}

test("Skruuvi: an opening lead away from the doubling partner's signal costs 5", async () => {
  assert.equal(await leadAfterSignal(1, false), 5);
});

test("Skruuvi: an opening lead in the signalled suit costs nothing", async () => {
  assert.equal(await leadAfterSignal(1, true), 0);
});

test("Skruuvi: the signal binds only the opening lead, not later leads", async () => {
  assert.equal(await leadAfterSignal(2, false), 0);
});

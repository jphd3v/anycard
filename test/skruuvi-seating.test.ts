import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent, GameEvent, GameState } from "../shared/schemas.js";

// Pagat and the Finnish handbook: partners always sit opposite, and between
// the three sets of 8 deals the players change seats so that each partners
// every other player for one set. Seat ids stay with the player.

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { legalIntentsForPlayer } = await import("../backend/src/rule-engine.js");
const { stepIntent } = await import("./integration/runner/validate.js");
const { projectSeat } = await import("../backend/src/view-projection.js");
const { createRandom, stringToSeed } =
  await import("../backend/src/util/random.js");

configureGameData(fsGameData);

const SEATS = ["N", "E", "S", "W"] as const;
type Seat = (typeof SEATS)[number];

type Rs = {
  phase: string;
  dealNumber: number;
  hasDealt: boolean;
  scores: Record<Seat, number>;
  lastDealDelta: Record<Seat, number>;
  mainPlayers: { bidder: Seat; partner: Seat } | null;
  recap: unknown[];
};

const rsOf = (state: GameState) => state.rulesState as Rs;

/** The partner each seat has in each set, per the seats' order round the table. */
const PARTNER_OF_N = { 1: "S", 2: "E", 3: "W" } as const;

const viewOf = (state: GameState, seat: Seat) =>
  projectSeat(
    state,
    { events: [], viewSalt: "seating", showActionsToAll: true },
    seat
  ).view;

const seatOrderSeenBy = (state: GameState, seat: Seat) =>
  viewOf(state, seat).seatOrder;

/**
 * A game driven by seeded random legal moves, recording who moved and what
 * the rules said after each move.
 */
function newGame(seed: string, firstDeal = 1, scores?: Record<Seat, number>) {
  const random = createRandom(stringToSeed(seed));
  const loaded = loadAndValidateGameConfig("skruuvi", seed);
  let state: GameState = {
    ...loaded,
    gameId: seed,
    rulesState: {
      ...(loaded.rulesState as object),
      dealNumber: firstDeal - 1,
      ...(scores ? { scores } : {}),
    },
  };
  const events: GameEvent[] = [];
  const step = async (intent: ClientIntent) => {
    const stepped = await stepIntent(state, events, {
      ...intent,
      gameId: state.gameId,
    } as ClientIntent);
    assert.ok(stepped.valid, `${JSON.stringify(intent)} is accepted`);
    events.push(...stepped.engineEvents);
    state = stepped.state;
    return stepped.engineEvents;
  };
  const start = () =>
    step({
      type: "action",
      gameId: state.gameId,
      playerId: state.currentPlayer ?? "N",
      action: "start-game",
    });
  /** Plays one random legal move; returns the seat that moved. */
  const randomMove = async (): Promise<Seat> => {
    const seats = state.currentPlayer ? [state.currentPlayer] : [...SEATS];
    const intents = seats.flatMap((seat) =>
      legalIntentsForPlayer(state, events, seat)
    );
    assert.ok(intents.length > 0, `a seat can move in ${rsOf(state).phase}`);
    const intent = intents[Math.floor(random() * intents.length)];
    await step(intent);
    return intent.playerId as Seat;
  };
  return {
    state: () => state,
    start,
    randomMove,
  };
}

/**
 * Plays a deal to its end; returns the seats that played each trick's cards in
 * order, and the main players once known.
 */
async function playDeal(game: ReturnType<typeof newGame>) {
  const tricks: Seat[][] = [];
  let main: Rs["mainPlayers"] = null;
  for (let moves = 0; moves < 2000 && rsOf(game.state()).hasDealt; moves++) {
    const before = rsOf(game.state());
    const mover = await game.randomMove();
    main = before.mainPlayers ?? main;
    if (before.phase !== "play") continue;
    const trick = tricks.at(-1);
    if (!trick || trick.length === 4) tricks.push([mover]);
    else trick.push(mover);
  }
  assert.equal(rsOf(game.state()).hasDealt, false, "the deal ends");
  return { tricks, main };
}

for (const [set, firstDeal] of [
  [1, 1],
  [2, 9],
  [3, 17],
] as const) {
  test(`Skruuvi set ${set}: partners sit opposite and play alternates between the sides`, async () => {
    const game = newGame(`SKRUUVI-SEATING-${set}`, firstDeal);
    await game.start();
    const partnerOf = (seat: Seat): Seat => {
      const pairs: Seat[][] = [
        ["N", PARTNER_OF_N[set]],
        SEATS.filter((s) => s !== "N" && s !== PARTNER_OF_N[set]),
      ];
      const pair = pairs.find((p) => p.includes(seat))!;
      return pair.find((s) => s !== seat)!;
    };

    // Every viewer is shown the same order, with partners opposite.
    const order = seatOrderSeenBy(game.state(), "S");
    assert.ok(order, "the view gives the seats' order round the table");
    for (const seat of SEATS) {
      assert.deepEqual(seatOrderSeenBy(game.state(), seat), order);
      const i = order.indexOf(seat);
      assert.equal(order[(i + 2) % 4], partnerOf(seat), `${seat}'s partner`);
    }

    // The auction goes round the table in that order from the dealer's left.
    const callers: Seat[] = [];
    for (let i = 0; i < 4; i++) {
      callers.push(game.state().currentPlayer as Seat);
      await game.randomMove();
      if (rsOf(game.state()).phase !== "auction") break;
    }
    for (let i = 1; i < callers.length; i++) {
      assert.equal(
        order[(order.indexOf(callers[i - 1]) + 1) % 4],
        callers[i],
        "the next caller sits on the left"
      );
      assert.notEqual(callers[i], partnerOf(callers[i - 1]));
    }

    const { tricks, main } = await playDeal(game);
    if (main) assert.equal(main.partner, partnerOf(main.bidder));
    assert.ok(tricks.length > 0);
    for (const trick of tricks) {
      for (let i = 1; i < trick.length; i++) {
        assert.notEqual(
          trick[i],
          partnerOf(trick[i - 1]),
          "a seat never plays straight after its partner"
        );
        assert.equal(order[(order.indexOf(trick[i - 1]) + 1) % 4], trick[i]);
      }
    }
  });
}

test("Skruuvi: the first deal of a set announces the seat change and the new partners", async () => {
  const game = newGame("SKRUUVI-SEATING-ANNOUNCE", 9);
  const events = await game.start();
  const announced = events.find((event) => event.type === "announce");
  assert.deepEqual(announced && "text" in announced && announced.text, {
    key: "Set {set}: players change seats. Partners now: {a} and {c}, {b} and {d}.",
    params: {
      set: 2,
      a: { seat: "N" },
      b: { seat: "W" },
      c: { seat: "E" },
      d: { seat: "S" },
    },
  });
  const later = newGame("SKRUUVI-SEATING-ANNOUNCE", 10);
  assert.ok(
    !(await later.start()).some((event) => event.type === "announce"),
    "other deals change no seats"
  );
});

test("Skruuvi: each player's total follows the player into the next set", async () => {
  const before: Record<Seat, number> = { N: 30, E: -10, S: 5, W: -25 };
  const game = newGame("SKRUUVI-SEATING-SCORES", 9, before);
  await game.start();
  for (const seat of SEATS) {
    assert.equal(
      viewOf(game.state(), seat)
        .piles.find((pile) => pile.id === `${seat}-hand`)
        ?.cards.every((card) => !card.faceDown),
      true,
      `${seat} still holds and sees its own hand`
    );
  }
  await playDeal(game);
  const { scores, lastDealDelta: delta } = rsOf(game.state());
  for (const seat of SEATS) {
    assert.equal(scores[seat], before[seat] + delta[seat], `${seat}'s total`);
  }
  // In set 2 N partners E and S partners W.
  assert.equal(delta.N, delta.E);
  assert.equal(delta.S, delta.W);
});

test("Skruuvi: over the 24 deals each player keeps an individual total", async () => {
  const game = newGame("SKRUUVI-SEATING-MATCH");
  const sums: Record<Seat, number> = { N: 0, E: 0, S: 0, W: 0 };
  for (let deal = 1; deal <= 24; deal++) {
    await game.start();
    assert.equal(rsOf(game.state()).dealNumber, deal);
    await playDeal(game);
    const { lastDealDelta: delta } = rsOf(game.state());
    const set = Math.ceil(deal / 8) as 1 | 2 | 3;
    const partner = PARTNER_OF_N[set];
    const others = SEATS.filter((s) => s !== "N" && s !== partner);
    assert.equal(delta.N, delta[partner], `deal ${deal}: N with ${partner}`);
    assert.equal(delta[others[0]], delta[others[1]]);
    for (const seat of SEATS) sums[seat] += delta[seat];
  }
  assert.deepEqual(rsOf(game.state()).scores, sums);
  assert.ok(game.state().outcome, "the match is over");
});

test("Skruuvi: any seated player may start the next deal, so a bot dealer does not stall the game", async () => {
  const game = newGame("SKRUUVI-ANY-STARTER");
  await game.start();
  await playDeal(game);
  const dealer = game.state().currentPlayer;
  const other = SEATS.find((seat) => seat !== dealer)!;
  const stepped = await stepIntent(game.state(), [], {
    type: "action",
    gameId: game.state().gameId,
    playerId: other,
    action: "start-game",
  });
  assert.ok(stepped.valid, `${other} starts the deal while ${dealer} deals`);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { english } from "../shared/phrase.js";
import type { ClientIntent, GameState } from "../shared/schemas.js";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { stepIntent } = await import("./integration/runner/validate.js");

configureGameData(fsGameData);

interface Position {
  /** Cards by label ("5♦", "JOKER"), in pile order; South is to move. */
  hands: Partial<Record<"S" | "N" | "W" | "E", string[]>>;
  melds?: Partial<Record<"A" | "B", string[][]>>;
  /** The discard pile, oldest first. */
  discard?: string[];
  /** 0 for an empty stock; otherwise the stock holds every other card. */
  deckSize?: 0;
  turnPhase?: "must-draw" | "play-or-discard";
  teamScores?: { A: number; B: number };
  /** Cards already in melds that South melded this turn. */
  playedThisTurn?: string[];
}

interface RulesState {
  phase: string;
  hasDealt: boolean;
  turnPhase: string;
  turnPlayerId: string;
  mandatoryMeldCardId: number | null;
  cardsPlayedToMeldsThisTurn: number[];
  teamScores: { A: number; B: number };
}

const rules = (state: GameState) => state.rulesState as RulesState;

async function build(position: Position) {
  const fresh: GameState = {
    ...loadAndValidateGameConfig("pinnacola", "PINNACOLA-RULES-1"),
    gameId: "pinnacola-rules",
  };
  const started = await stepIntent(fresh, [], {
    type: "action",
    gameId: fresh.gameId,
    playerId: "S",
    action: "start-game",
  });
  assert.ok(started.valid, "the deal starts");
  const state = structuredClone(started.state);

  const free = new Map<string, number[]>();
  for (const card of Object.values(state.cards)) {
    free.set(card.label!, [...(free.get(card.label!) ?? []), card.id]);
  }
  const take = (labels: string[]) =>
    labels.map((label) => {
      const id = free.get(label)?.shift();
      assert.ok(id !== undefined, `a free ${label}`);
      return id;
    });

  for (const pile of Object.values(state.piles)) pile.cardIds = [];
  const fillers = { S: "3♣", N: "3♣", W: "4♠", E: "6♠" };
  for (const seat of ["S", "N", "W", "E"] as const) {
    state.piles[`${seat}-hand`].cardIds = take(
      position.hands[seat] ?? [fillers[seat]]
    );
  }
  for (const team of ["A", "B"] as const) {
    (position.melds?.[team] ?? []).forEach((meld, i) => {
      state.piles[`${team}-meld-${i}`].cardIds = take(meld);
    });
  }
  state.piles.discard.cardIds = take(position.discard ?? []);
  const rest = [...free.values()].flat();
  // With an empty stock the cards not laid out go to East's hand.
  if (position.deckSize === 0) state.piles["E-hand"].cardIds.push(...rest);
  else state.piles.deck.cardIds = rest;

  state.currentPlayer = "S";
  const rulesState = rules(state);
  rulesState.turnPlayerId = "S";
  rulesState.turnPhase = position.turnPhase ?? "play-or-discard";
  rulesState.mandatoryMeldCardId = null;
  rulesState.cardsPlayedToMeldsThisTurn = (position.playedThisTurn ?? []).map(
    (label) =>
      [...state.piles["A-meld-0"].cardIds].find(
        (id) => state.cards[id].label === label
      )!
  );
  if (position.teamScores) rulesState.teamScores = position.teamScores;
  return state;
}

const idOf = (state: GameState, pileId: string, label: string) => {
  const id = state.piles[pileId].cardIds.find(
    (cardId) => state.cards[cardId].label === label
  );
  assert.ok(id !== undefined, `${label} in ${pileId}`);
  return id;
};

function move(
  state: GameState,
  fromPileId: string,
  toPileId: string,
  labels: string[],
  extra: { targetIndex?: number } = {}
) {
  const cardIds = labels.map((label) => idOf(state, fromPileId, label));
  return stepIntent(state, [], {
    type: "move",
    gameId: state.gameId,
    playerId: "S",
    fromPileId,
    toPileId,
    ...(cardIds.length === 1 ? { cardId: cardIds[0] } : { cardIds }),
    ...extra,
  } as ClientIntent);
}

/** South goes out by discarding its last card, K♥. */
async function goOut(position: Omit<Position, "hands"> & Position["hands"]) {
  const { melds, teamScores, ...hands } = position;
  const state = await build({
    hands: { S: ["K♥"], N: ["3♣"], W: ["A♦"], E: ["JOKER"], ...hands },
    melds,
    teamScores,
  });
  const result = await move(state, "S-hand", "discard", ["K♥"]);
  assert.ok(result.valid, JSON.stringify(result));
  return result.state;
}

test("a Pinnacola team that goes out scores its melds plus 100, less its hands", async () => {
  const after = await goOut({
    melds: { A: [["7♥", "8♥", "9♥"]], B: [["5♣", "5♦", "5♥"]] },
  });
  // A: 30 + 100 - 5 (North's 3♣). B: 15 - 15 (A♦) - 30 (joker).
  assert.deepEqual(rules(after).teamScores, { A: 125, B: -30 });
  assert.equal(rules(after).phase, "dealing");
  assert.equal(rules(after).hasDealt, false);
  assert.equal(after.winner, null);
});

test("Pinnacola pokers score 40 for 2-5, 80 for 6-K and 120 for aces", async () => {
  const after = await goOut({
    melds: {
      A: [
        ["9♣", "9♦", "9♥", "9♠"],
        ["A♣", "A♦", "A♥", "A♠"],
        ["5♣", "5♦", "5♥", "5♠"],
      ],
    },
  });
  // cards 40 + 60 + 20, pokers 80 + 120 + 40, closing 100, North's 3♣ -5
  assert.equal(rules(after).teamScores.A, 455);
});

test("a Pinnacola poker of jokers scores 500", async () => {
  const after = await goOut({
    melds: { A: [["JOKER", "JOKER", "JOKER", "JOKER"]] },
    E: ["4♣"],
  });
  // jokers 120, poker 500, closing 100, North's 3♣ -5
  assert.equal(rules(after).teamScores.A, 715);
});

test("a clean Pinnacola pinnacola doubles the team's meld cards but not its bonuses", async () => {
  const after = await goOut({
    melds: {
      A: [
        ["3♥", "4♥", "5♥", "6♥", "7♥", "8♥", "9♥"],
        ["Q♣", "Q♦", "Q♥"],
        ["K♣", "K♦", "K♥", "K♠"],
      ],
    },
  });
  // (55 + 30 + 40) x 2 + poker 80 + closing 100 - 5
  assert.equal(rules(after).teamScores.A, 425);
});

test("a Pinnacola 7-card run with a joker doubles nothing", async () => {
  const after = await goOut({
    melds: { A: [["3♥", "4♥", "JOKER", "6♥", "7♥", "8♥", "9♥"]] },
  });
  // 5 + 5 + 30 + 40 + closing 100 - 5
  assert.equal(rules(after).teamScores.A, 175);
});

test("a Pinnacola black two counts 20, in a meld and in hand", async () => {
  const after = await goOut({
    melds: { A: [["7♥", "8♥", "2♠"]] },
    N: ["2♣"],
  });
  // 10 + 10 + 20 + closing 100 - 20
  assert.equal(rules(after).teamScores.A, 120);
});

const aceToKing = (suit: string) =>
  ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"].map(
    (rank) => `${rank}${suit}`
  );

test("a Pinnacola pinnacolone, a clean run from ace to ace, scores 1500, closes the hand and wins the match when melded", async () => {
  const state = await build({
    hands: { S: ["A♥", "Q♣", "K♣"] },
    melds: { A: [aceToKing("♥")] },
    teamScores: { A: 200, B: 600 },
  });
  const result = await move(state, "S-hand", "A-meld-0", ["A♥"]);
  assert.ok(result.valid, JSON.stringify(result));
  assert.equal(result.state.winner, "Team A");
  assert.equal(rules(result.state).phase, "ended");
  assert.equal(result.state.currentPlayer, null);
  // A: run cards 130 doubled as a clean run + 1500 + closing 100, less
  // South's 20 and North's 3♣ 5. B: less West's 4♠ 5 and East's 6♠ 10.
  assert.deepEqual(rules(result.state).teamScores, { A: 2035, B: 585 });
});

test("a Pinnacola pinnacolone may be completed with the last card in hand", async () => {
  const state = await build({
    hands: { S: ["A♥"] },
    melds: { A: [aceToKing("♥")] },
  });
  const result = await move(state, "S-hand", "A-meld-0", ["A♥"]);
  assert.ok(result.valid, JSON.stringify(result));
  assert.equal(result.state.winner, "Team A");
});

test("a Pinnacola clean run from ace to king is no pinnacolone", async () => {
  const state = await build({
    hands: { S: ["K♥", "Q♣"] },
    melds: { A: [aceToKing("♥").slice(0, 12)] },
  });
  const result = await move(state, "S-hand", "A-meld-0", ["K♥"]);
  assert.ok(result.valid, JSON.stringify(result));
  assert.equal(result.state.winner, null);
  assert.equal(rules(result.state).phase, "playing");
});

test("a Pinnacola run holds two aces only as a clean pinnacolone", async () => {
  const short = await build({
    hands: { S: ["A♥", "Q♣"] },
    melds: { A: [["A♥", "2♥", "3♥"]] },
  });
  const refused = await move(short, "S-hand", "A-meld-0", ["A♥"]);
  assert.equal(refused.valid, false);

  const withJoker = aceToKing("♥");
  withJoker[6] = "JOKER";
  const dirty = await build({
    hands: { S: ["A♥", "Q♣"] },
    melds: { A: [withJoker] },
  });
  const alsoRefused = await move(dirty, "S-hand", "A-meld-0", ["A♥"]);
  assert.equal(alsoRefused.valid, false);
});

test("a Pinnacola partnership match ends once a team has 1500, and the higher total wins", async () => {
  const after = await goOut({
    melds: { A: [["7♥", "8♥", "9♥"]], B: [["5♣", "5♦", "5♥"]] },
    teamScores: { A: 1450, B: 1490 },
  });
  assert.deepEqual(rules(after).teamScores, { A: 1575, B: 1460 });
  assert.equal(after.winner, "Team A");
  assert.equal(rules(after).phase, "ended");
});

test("a Pinnacola match goes on past 1000", async () => {
  const after = await goOut({
    melds: { A: [["7♥", "8♥", "9♥"]], B: [["5♣", "5♦", "5♥"]] },
    teamScores: { A: 950, B: 990 },
  });
  assert.deepEqual(rules(after).teamScores, { A: 1075, B: 960 });
  assert.equal(after.winner, null);
  assert.equal(rules(after).phase, "dealing");
});

test("a Pinnacola match whose totals are level at 1500 or more is a tie", async () => {
  const after = await goOut({
    melds: { A: [["7♥", "8♥", "9♥"]], B: [["5♣", "5♦", "5♥"]] },
    teamScores: { A: 1450, B: 1605 },
  });
  assert.deepEqual(rules(after).teamScores, { A: 1575, B: 1575 });
  assert.equal(after.winner, null);
  assert.deepEqual(after.outcome, { kind: "tie" });
  assert.equal(rules(after).phase, "ended");
});

test("a Pinnacola discard pickup needs the deepest card to be melded at once", async () => {
  const state = await build({
    hands: { S: ["K♣", "K♥", "3♦", "7♠"] },
    discard: ["4♣", "Q♦", "K♦"],
    turnPhase: "must-draw",
  });
  const refused = await move(state, "discard", "S-hand", ["Q♦"]);
  assert.equal(refused.valid, false);
  assert.match(english(refused.reason), /deepest card can be melded/);

  const taken = await move(state, "discard", "S-hand", ["K♦"]);
  assert.ok(taken.valid, JSON.stringify(taken));
  assert.equal(rules(taken.state).turnPhase, "must-meld-deepest");
  assert.deepEqual(taken.state.piles.discard.cardIds.length, 2);

  const early = await move(taken.state, "S-hand", "discard", ["3♦"]);
  assert.equal(early.valid, false);

  const melded = await move(taken.state, "S-hand", "A-meld-0", [
    "K♣",
    "K♥",
    "K♦",
  ]);
  assert.ok(melded.valid, JSON.stringify(melded));
  assert.equal(rules(melded.state).turnPhase, "play-or-discard");
});

test("a Pinnacola pickup takes the chosen card and every card discarded after it", async () => {
  const state = await build({
    hands: { S: ["K♣", "K♥", "3♦"] },
    discard: ["4♣", "K♦", "9♠", "5♥"],
    turnPhase: "must-draw",
  });
  const taken = await move(state, "discard", "S-hand", ["K♦"]);
  assert.ok(taken.valid, JSON.stringify(taken));
  assert.deepEqual(
    taken.state.piles.discard.cardIds.map((id) => taken.state.cards[id].label),
    ["4♣"]
  );
  assert.equal(taken.state.piles["S-hand"].cardIds.length, 6);
});

test("a Pinnacola black two stays in its meld but may change place in it", async () => {
  const state = await build({
    hands: { S: ["9♣", "4♦"] },
    melds: {
      A: [
        ["7♥", "8♥", "2♠"],
        ["Q♣", "Q♦", "Q♥"],
      ],
    },
  });
  const moved = await move(state, "A-meld-0", "A-meld-1", ["2♠"]);
  assert.equal(moved.valid, false);
  assert.match(english(moved.reason), /Black twos are fixed/);

  const reordered = await move(state, "A-meld-0", "A-meld-0", ["2♠"], {
    targetIndex: 0,
  });
  assert.ok(reordered.valid, JSON.stringify(reordered));
  assert.deepEqual(
    reordered.state.piles["A-meld-0"].cardIds.map(
      (id) => reordered.state.cards[id].label
    ),
    ["2♠", "7♥", "8♥"]
  );
});

test("a Pinnacola joker is replaced by the card it stands for and must be melded again", async () => {
  const state = await build({
    hands: { S: ["6♥", "9♣", "4♦"] },
    melds: {
      A: [
        ["5♥", "JOKER", "7♥"],
        ["Q♣", "Q♦", "Q♥"],
      ],
    },
  });
  const replaced = await move(state, "S-hand", "A-meld-0", ["6♥"]);
  assert.ok(replaced.valid, JSON.stringify(replaced));
  assert.equal(rules(replaced.state).turnPhase, "must-reuse-joker");
  const jokerId = rules(replaced.state).mandatoryMeldCardId!;
  assert.equal(replaced.state.cards[jokerId].rank, "JOKER");
  assert.ok(replaced.state.piles["S-hand"].cardIds.includes(jokerId));

  const discard = await move(replaced.state, "S-hand", "discard", ["9♣"]);
  assert.equal(discard.valid, false);

  const reused = await move(replaced.state, "S-hand", "A-meld-1", ["JOKER"]);
  assert.ok(reused.valid, JSON.stringify(reused));
  assert.equal(rules(reused.state).turnPhase, "play-or-discard");
});

/**
 * Melds keep no record of which end a joker holds, so a natural at either
 * end of a run counts as the card the joker stands for.
 */
test("a Pinnacola joker at the end of a run is replaced by a card at either end", async () => {
  const state = await build({
    hands: { S: ["4♥", "9♣", "4♦"] },
    melds: {
      A: [
        ["5♥", "6♥", "JOKER"],
        ["Q♣", "Q♦", "Q♥"],
      ],
    },
  });
  const replaced = await move(state, "S-hand", "A-meld-0", ["4♥"]);
  assert.ok(replaced.valid, JSON.stringify(replaced));
  assert.equal(rules(replaced.state).turnPhase, "must-reuse-joker");
});

test("a Pinnacola meld of wild cards alone is refused, unless it is four jokers", async () => {
  const state = await build({
    hands: { S: ["JOKER", "JOKER", "2♠", "9♣", "4♦"] },
  });
  const result = await move(state, "S-hand", "A-meld-0", [
    "JOKER",
    "JOKER",
    "2♠",
  ]);
  assert.equal(result.valid, false);
});

test("a Pinnacola seat can't discard while a team meld has fewer than 3 cards", async () => {
  const state = await build({
    hands: { S: ["9♣", "4♦"] },
    melds: { A: [["7♥", "8♥"]] },
  });
  const result = await move(state, "S-hand", "discard", ["9♣"]);
  assert.equal(result.valid, false);
  assert.match(english(result.reason), /at least 3 cards/);
});

test("a Pinnacola hand ends with no closing bonus when the stock is empty and no pickup is legal", async () => {
  const state = await build({
    hands: { S: ["3♣", "4♦"], N: ["5♠"], W: ["K♠"], E: ["9♦"] },
    melds: { A: [["7♥", "8♥", "9♥"]], B: [["J♣", "J♦", "J♥"]] },
    discard: ["Q♠"],
    deckSize: 0,
    turnPhase: "must-draw",
  });
  const result = await stepIntent(state, [], {
    type: "action",
    gameId: state.gameId,
    playerId: "S",
    action: "end-hand-blocked",
  });
  assert.ok(result.valid, JSON.stringify(result));
  // A: 30 - 10 (South) - 5 (North). B: 30 - 10 (West) - East's hand.
  const east = state.piles["E-hand"].cardIds.map((id) => state.cards[id]);
  const eastPoints = east.reduce(
    (sum, card) =>
      sum +
      (card.rank === "JOKER"
        ? 30
        : card.rank === "2" && ["♠", "♣"].includes(card.suit!)
          ? 20
          : card.rank === "A"
            ? 15
            : ["2", "3", "4", "5"].includes(card.rank!)
              ? 5
              : 10),
    0
  );
  assert.deepEqual(rules(result.state).teamScores, {
    A: 15,
    B: 20 - eastPoints,
  });
  assert.equal(rules(result.state).phase, "dealing");
  assert.equal(result.state.currentPlayer, null);
});

test("a Pinnacola seat facing an empty stock must take a legal pickup", async () => {
  const state = await build({
    hands: { S: ["3♣", "4♦"] },
    melds: { A: [["7♥", "8♥", "9♥"]] },
    discard: ["10♥"],
    deckSize: 0,
    turnPhase: "must-draw",
  });
  const result = await stepIntent(state, [], {
    type: "action",
    gameId: state.gameId,
    playerId: "S",
    action: "end-hand-blocked",
  });
  assert.equal(result.valid, false);
  assert.match(english(result.reason), /must take from the discard pile/);
});

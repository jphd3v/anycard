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

type Team = "A" | "B";

interface Position {
  /** Cards by label ("5♦", "Joker"), in pile order; South is to move. */
  hands: Partial<Record<"S" | "W" | "N" | "E", string[]>>;
  /** Melds per team, keyed by rank. */
  melds?: Partial<Record<Team, Record<string, string[]>>>;
  redThrees?: Partial<Record<Team, string[]>>;
  /** The discard pile, oldest first. */
  discard?: string[];
  /** 0 for an empty stock; otherwise the stock holds every other card. */
  deckSize?: 0;
  turnPhase?: "must-draw" | "meld-or-discard";
  gameScore?: Record<Team, number>;
}

interface RulesState {
  phase: string;
  hasDealt: boolean;
  turnPhase: string;
  turnStartTeamHadMeld: Record<Team, boolean>;
  gameScore: Record<Team, number>;
  lastHandScore: Record<Team, number>;
}

const rules = (state: GameState) => state.rulesState as RulesState;

async function build(position: Position) {
  const fresh: GameState = {
    ...loadAndValidateGameConfig("canasta", "CANASTA-RULES-1"),
    gameId: "canasta-rules",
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
  const fillers = { S: "9♣", W: "A♣", N: "4♦", E: "5♠" };
  for (const seat of ["S", "W", "N", "E"] as const) {
    state.piles[`${seat}-hand`].cardIds = take(
      position.hands[seat] ?? [fillers[seat]]
    );
  }
  for (const team of ["A", "B"] as const) {
    for (const [rank, meld] of Object.entries(position.melds?.[team] ?? {})) {
      state.piles[`${team}-meld-${rank}`].cardIds = take(meld);
    }
    state.piles[`${team}-red3`].cardIds = take(
      position.redThrees?.[team] ?? []
    );
  }
  state.piles.discard.cardIds = take(position.discard ?? ["6♣"]);
  const rest = [...free.values()].flat();
  // With an empty stock the cards not laid out go to East's hand.
  if (position.deckSize === 0) state.piles["E-hand"].cardIds.push(...rest);
  else state.piles.deck.cardIds = rest;

  state.currentPlayer = "S";
  const rulesState = rules(state);
  rulesState.turnPhase = position.turnPhase ?? "meld-or-discard";
  rulesState.turnStartTeamHadMeld = {
    A: Object.keys(position.melds?.A ?? {}).length > 0,
    B: Object.keys(position.melds?.B ?? {}).length > 0,
  };
  if (position.gameScore) rulesState.gameScore = position.gameScore;
  return state;
}

const idOf = (state: GameState, pileId: string, label: string, nth = 0) => {
  const ids = state.piles[pileId].cardIds.filter(
    (cardId) => state.cards[cardId].label === label
  );
  assert.ok(ids[nth] !== undefined, `${label} in ${pileId}`);
  return ids[nth];
};

function move(
  state: GameState,
  fromPileId: string,
  toPileId: string,
  labels: string[]
) {
  const seen = new Map<string, number>();
  const cardIds = labels.map((label) => {
    const n = seen.get(label) ?? 0;
    seen.set(label, n + 1);
    return idOf(state, fromPileId, label, n);
  });
  return stepIntent(state, [], {
    type: "move",
    gameId: state.gameId,
    playerId: "S",
    fromPileId,
    toPileId,
    ...(cardIds.length === 1 ? { cardId: cardIds[0] } : { cardIds }),
  } as ClientIntent);
}

const act = (state: GameState, action: string) =>
  stepIntent(state, [], {
    type: "action",
    gameId: state.gameId,
    playerId: "S",
    action,
  });

const kings = ["K♣", "K♦", "K♥", "K♠", "K♣", "K♦", "K♥"];

/** South goes out by discarding its last card, 9♣. */
async function goOut(position: Omit<Position, "hands">) {
  const state = await build({ ...position, hands: { S: ["9♣"] } });
  const result = await move(state, "S-hand", "discard", ["9♣"]);
  assert.ok(result.valid, JSON.stringify(result));
  return result.state;
}

test("a Canasta side that goes out scores 100, its natural canasta 500 and its cards; an unmelded side's red three costs 100", async () => {
  const after = await goOut({
    melds: { A: { K: kings } },
    redThrees: { B: ["3♥"] },
  });
  // A: kings 70 + natural canasta 500 + going out 100 - North's 4♦ 5.
  // B: red three -100 (no meld) - West's A♣ 20 - East's 5♠ 5.
  assert.deepEqual(rules(after).lastHandScore, { A: 665, B: -125 });
  assert.deepEqual(rules(after).gameScore, { A: 665, B: -125 });
  assert.equal(rules(after).phase, "setup");
  assert.equal(after.currentPlayer, null);
  assert.equal(after.winner, null);
});

test("a Canasta mixed canasta scores 300, and four red threes score 800 for a side that has melded", async () => {
  const after = await goOut({
    melds: {
      A: { Q: ["Q♣", "Q♦", "Q♥", "Q♠", "Q♣", "2♣", "Joker"] },
      B: { 7: ["7♣", "7♦", "7♥"] },
    },
    redThrees: { A: ["3♥", "3♥", "3♦", "3♦"] },
  });
  // A: queens 50 + 2 20 + joker 50, mixed canasta 300, red threes 4 x 100
  // + 400, going out 100, North's 4♦ -5.
  // B: sevens 15, West's A♣ -20, East's 5♠ -5.
  assert.deepEqual(rules(after).lastHandScore, { A: 1315, B: -10 });
});

/**
 * Pagat's classic rules count four red threes as 800 either way, negative
 * for a side that has not melded; the rules text says "+400" only.
 */
test("a Canasta side with four red threes and no meld loses 800", async () => {
  const after = await goOut({
    melds: { A: { K: kings } },
    redThrees: { B: ["3♥", "3♥", "3♦", "3♦"] },
  });
  assert.equal(rules(after).lastHandScore.B, -825);
});

test("a Canasta seat goes out by melding its last card", async () => {
  const state = await build({
    hands: { S: ["8♣"] },
    melds: { A: { K: kings, 8: ["8♦", "8♥", "8♠"] } },
  });
  const melded = await move(state, "S-hand", "A-meld-8", ["8♣"]);
  assert.ok(melded.valid, JSON.stringify(melded));
  const out = await act(melded.state, "go-out");
  assert.ok(out.valid, JSON.stringify(out));
  // kings 70 + 500, eights 40, going out 100, North's 4♦ -5
  assert.equal(rules(out.state).lastHandScore.A, 705);
  assert.equal(out.state.currentPlayer, null);
});

test("a Canasta side without a canasta can't go out", async () => {
  const state = await build({
    hands: { S: ["9♣"] },
    melds: { A: { 8: ["8♦", "8♥", "8♠"] } },
  });
  const result = await move(state, "S-hand", "discard", ["9♣"]);
  assert.equal(result.valid, false);
  assert.match(english(result.reason), /needs a canasta/);
});

test("a Canasta seat going out may meld three black threes, which score 5 each", async () => {
  const state = await build({
    hands: { S: ["3♣", "3♠", "3♣", "9♦"] },
    melds: { A: { K: kings } },
  });
  let current = state;
  for (const label of ["3♣", "3♠", "3♣"]) {
    const step = await move(current, "S-hand", "A-black3-out", [label]);
    assert.ok(step.valid, JSON.stringify(step));
    current = step.state;
  }
  const out = await move(current, "S-hand", "discard", ["9♦"]);
  assert.ok(out.valid, JSON.stringify(out));
  // kings 70 + 500, black threes 15, going out 100, North's 4♦ -5
  assert.equal(rules(out.state).lastHandScore.A, 680);
});

test("a Canasta seat can't lay down black threes it can't make three of", async () => {
  const state = await build({
    hands: { S: ["3♣", "3♠", "9♦"] },
    melds: { A: { K: kings } },
  });
  const result = await move(state, "S-hand", "A-black3-out", ["3♣"]);
  assert.equal(result.valid, false);
  assert.match(english(result.reason), /three or four together/);
});

for (const [score, min, short, enough] of [
  [-200, 15, null, ["4♣", "4♦", "4♥"]],
  [1600, 90, ["K♣", "K♦", "K♥"], ["A♣", "A♦", "A♥", "Joker"]],
  [3000, 120, ["A♣", "A♦", "A♥", "Joker"], ["A♣", "A♦", "Joker", "Joker"]],
] as const) {
  test(`a Canasta side on ${score} needs a first meld worth ${min}`, async () => {
    if (short) {
      const state = await build({
        hands: { S: [...short, "9♦", "5♣"] },
        gameScore: { A: score, B: 0 },
      });
      const melded = await move(state, "S-hand", `A-meld-${short[0][0]}`, [
        ...short,
      ]);
      // Refused when melded, or at the discard that ends the turn.
      const refused = melded.valid
        ? await move(melded.state, "S-hand", "discard", ["9♦"])
        : melded;
      assert.equal(refused.valid, false);
      assert.match(
        english(refused.reason),
        new RegExp(`(needs|at least) ${min} points`)
      );
    }
    const state = await build({
      hands: { S: [...enough, "9♦", "5♣"] },
      gameScore: { A: score, B: 0 },
    });
    const melded = await move(state, "S-hand", `A-meld-${enough[0][0]}`, [
      ...enough,
    ]);
    assert.ok(melded.valid, JSON.stringify(melded));
    const accepted = await move(melded.state, "S-hand", "discard", ["9♦"]);
    assert.ok(accepted.valid, JSON.stringify(accepted));
  });
}

test("a Canasta pile that isn't frozen is taken with one natural and a wild", async () => {
  const state = await build({
    hands: { S: ["9♣", "2♣", "5♠", "6♠"] },
    melds: { A: { 8: ["8♦", "8♥", "8♠"] } },
    discard: ["4♣", "9♦"],
    turnPhase: "must-draw",
  });
  const taken = await move(state, "discard", "A-meld-9", ["9♦"]);
  assert.ok(taken.valid, JSON.stringify(taken));
  assert.deepEqual(
    taken.state.piles["A-meld-9"].cardIds
      .map((id) => taken.state.cards[id].label)
      .sort(),
    ["2♣", "9♣", "9♦"]
  );
  assert.equal(taken.state.piles.discard.cardIds.length, 0);
  assert.ok(
    taken.state.piles["S-hand"].cardIds.some(
      (id) => taken.state.cards[id].label === "4♣"
    )
  );
});

test("a Canasta seat facing an empty stock must take the pile when it can", async () => {
  const state = await build({
    hands: { S: ["9♣", "5♠", "6♠"] },
    melds: { A: { 8: ["8♦", "8♥", "8♠"] } },
    discard: ["8♣"],
    deckSize: 0,
    turnPhase: "must-draw",
  });
  const result = await act(state, "end-hand-empty-stock");
  assert.equal(result.valid, false);
  assert.match(english(result.reason), /must take the discard pile/);
});

test("a Canasta hand ends with no going-out bonus when the stock is empty and the pile can't be taken", async () => {
  const state = await build({
    hands: { S: ["9♣", "5♠"] },
    melds: { A: { 8: ["8♦", "8♥", "8♠"] } },
    discard: ["Q♣"],
    deckSize: 0,
    turnPhase: "must-draw",
  });
  const result = await act(state, "end-hand-empty-stock");
  assert.ok(result.valid, JSON.stringify(result));
  // A: eights 30 - South's 15 - North's 4♦ 5.
  assert.equal(rules(result.state).lastHandScore.A, 10);
  assert.equal(rules(result.state).phase, "setup");
  assert.equal(result.state.currentPlayer, null);
});

test("a Canasta match ends after the hand that takes a side to 5000, and the higher total wins", async () => {
  const after = await goOut({
    melds: { A: { K: kings } },
    gameScore: { A: 4500, B: 4900 },
  });
  assert.deepEqual(rules(after).gameScore, { A: 5165, B: 4875 });
  assert.equal(after.winner, "Team A (S & N)");
  assert.equal(rules(after).phase, "ended");
});

test("a Canasta match whose totals are level at 5000 or more is a tie", async () => {
  const after = await goOut({
    melds: { A: { K: kings } },
    gameScore: { A: 4500, B: 5190 },
  });
  assert.deepEqual(rules(after).gameScore, { A: 5165, B: 5165 });
  assert.equal(after.winner, null);
  assert.deepEqual(after.outcome, { kind: "tie" });
});

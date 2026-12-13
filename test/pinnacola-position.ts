import assert from "node:assert/strict";
import type { ClientIntent, GameState } from "../shared/schemas.js";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { stepIntent } = await import("./integration/runner/validate.js");

configureGameData(fsGameData);

export interface Position {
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

export const rules = (state: GameState) => state.rulesState as RulesState;

export async function build(position: Position) {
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

export const idOf = (state: GameState, pileId: string, label: string) => {
  const id = state.piles[pileId].cardIds.find(
    (cardId) => state.cards[cardId].label === label
  );
  assert.ok(id !== undefined, `${label} in ${pileId}`);
  return id;
};

export function move(
  state: GameState,
  fromPileId: string,
  toPileId: string,
  labels: string[],
  extra: { targetIndex?: number } = {}
) {
  const cardIds: number[] = [];
  for (const label of labels) {
    const id = state.piles[fromPileId].cardIds.find(
      (cardId) =>
        state.cards[cardId].label === label && !cardIds.includes(cardId)
    );
    assert.ok(id !== undefined, `${label} in ${fromPileId}`);
    cardIds.push(id);
  }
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
export async function goOut(
  position: Omit<Position, "hands"> & Position["hands"]
) {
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

/** A clean pinnacola (55 points) and a poker of kings (40, bonus 80). */
export const pinnacola = ["3♥", "4♥", "5♥", "6♥", "7♥", "8♥", "9♥"];
export const poker = ["K♣", "K♦", "K♥", "K♠"];

import assert from "node:assert/strict";
import type { ClientIntent, GameState } from "../shared/schemas.js";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { stepIntent } = await import("./integration/runner/validate.js");

configureGameData(fsGameData);

export type Team = "A" | "B";

export interface Position {
  /** Cards by label ("5♦", "Joker"), in pile order; South is to move. */
  hands: Partial<Record<"S" | "W" | "N" | "E", string[]>>;
  /** Melds per team, keyed by rank. */
  melds?: Partial<Record<Team, Record<string, string[]>>>;
  redThrees?: Partial<Record<Team, string[]>>;
  /** The discard pile, oldest first. */
  discard?: string[];
  /** 0 for an empty stock; otherwise the stock holds every other card. */
  deckSize?: 0;
  /** The whole stock, bottom first; the cards not laid out go to East's hand. */
  deck?: string[];
  /** Seats that melded on an earlier turn of the hand. */
  meldedBefore?: string[];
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
  meldHistory: Record<string, { hasMeldedEver: boolean }>;
  dealerIndex: number;
}

export const rules = (state: GameState) => state.rulesState as RulesState;

export async function build(position: Position) {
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
  const stock = position.deck ? take(position.deck) : null;
  const rest = [...free.values()].flat();
  // With an empty or given stock the cards not laid out go to East's hand.
  if (position.deckSize === 0 || stock) {
    state.piles["E-hand"].cardIds.push(...rest);
    state.piles.deck.cardIds = stock ?? [];
  } else state.piles.deck.cardIds = rest;

  state.currentPlayer = "S";
  const rulesState = rules(state);
  rulesState.turnPhase = position.turnPhase ?? "meld-or-discard";
  rulesState.turnStartTeamHadMeld = {
    A: Object.keys(position.melds?.A ?? {}).length > 0,
    B: Object.keys(position.melds?.B ?? {}).length > 0,
  };
  if (position.gameScore) rulesState.gameScore = position.gameScore;
  rulesState.meldHistory = Object.fromEntries(
    (position.meldedBefore ?? []).map((seat) => [seat, { hasMeldedEver: true }])
  );
  return state;
}

export const idOf = (
  state: GameState,
  pileId: string,
  label: string,
  nth = 0
) => {
  const ids = state.piles[pileId].cardIds.filter(
    (cardId) => state.cards[cardId].label === label
  );
  assert.ok(ids[nth] !== undefined, `${label} in ${pileId}`);
  return ids[nth];
};

export function move(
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

export const act = (state: GameState, action: string) =>
  stepIntent(state, [], {
    type: "action",
    gameId: state.gameId,
    playerId: "S",
    action,
  });

export const kings = ["K♣", "K♦", "K♥", "K♠", "K♣", "K♦", "K♥"];

/** South goes out by discarding its last card, 9♣. */
export async function goOut(position: Omit<Position, "hands">) {
  const state = await build({ ...position, hands: { S: ["9♣"] } });
  const result = await move(state, "S-hand", "discard", ["9♣"]);
  assert.ok(result.valid, JSON.stringify(result));
  return result.state;
}

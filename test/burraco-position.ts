import assert from "node:assert/strict";
import type { ClientIntent, GameState } from "../shared/schemas.js";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { stepIntent } = await import("./integration/runner/validate.js");

configureGameData(fsGameData);

export const SEATS = ["S", "W", "N", "E"];
export const teamOf = (seat: string) =>
  seat === "S" || seat === "N" ? "A" : "B";
export const nextOf = (seat: string) => SEATS[(SEATS.indexOf(seat) + 1) % 4];
export const partnerOf = (seat: string) => nextOf(nextOf(seat));

export interface Position {
  /** Cards by label ("5♦", "Joker"), in pile order. */
  hand: string[];
  /** The melds of the seat's team. */
  melds?: string[][];
  partnerHand?: string[];
  /** The hands of the seat to the left and the seat to the right. */
  leftHand?: string[];
  rightHand?: string[];
  opponentMelds?: string[][];
  /** Deck cards, top last; the rest of the pack goes to the discard pile. */
  deck?: string[];
  deckSize?: number;
  /** The whole discard pile; the rest of the pack then goes to the deck. */
  discard?: string[];
  pozzettoTaken?: boolean;
  turnPhase?: "must-draw" | "meld-or-discard";
  totalScores?: Record<string, number>;
}

export interface Built {
  state: GameState;
  seat: string;
  partner: string;
  left: string;
  right: string;
  team: string;
  opponents: string;
  /** Card ids per label as placed, in the order of `labels`. */
  ids: (labels: string[]) => number[];
}

interface RulesState {
  turnPhase: string;
  hasDealt: boolean;
  phase: string;
  dealNumber: number;
  dealerIndex: number;
  hasTakenPozzetto: Record<string, boolean>;
  pendingPozzettoPickup: Record<string, string | null>;
  pozzettoPileByTeam: Record<string, string | null>;
  totalScores: Record<string, number>;
  lastHandScores: Record<string, number>;
  terminalAfterDiscard: boolean;
  singleDiscardTurns: number;
}

export const rules = (state: GameState) => state.rulesState as RulesState;

export async function dealt(seed: string): Promise<GameState> {
  const fresh: GameState = {
    ...loadAndValidateGameConfig("burraco", seed),
    gameId: "burraco-rules",
  };
  const started = await stepIntent(fresh, [], {
    type: "action",
    gameId: fresh.gameId,
    playerId: fresh.players[0].id,
    action: "start-game",
  });
  assert.ok(started.valid, "the deal starts");
  return started.state;
}

/** The first seat to move, at a hand laid out as `position` describes. */
export async function build(position: Position): Promise<Built> {
  const state = structuredClone(await dealt("BURRACO-RULES-1"));
  const seat = state.currentPlayer!;
  const partner = partnerOf(seat);
  const left = nextOf(seat);
  const right = nextOf(partner);
  const team = teamOf(seat);
  const opponents = teamOf(left);

  const free = new Map<string, number[]>();
  for (const card of Object.values(state.cards)) {
    const label = card.rank === "JOKER" ? "Joker" : card.label!;
    free.set(label, [...(free.get(label) ?? []), card.id]);
  }
  const placedByLabel = new Map<string, number[]>();
  const take = (labels: string[]) =>
    labels.map((label) => {
      const id = free.get(label)?.shift();
      assert.ok(id !== undefined, `a free ${label}`);
      placedByLabel.set(label, [...(placedByLabel.get(label) ?? []), id]);
      return id;
    });

  for (const pile of Object.values(state.piles)) pile.cardIds = [];
  state.piles[`${seat}-hand`].cardIds = take(position.hand);
  state.piles[`${partner}-hand`].cardIds = take(
    position.partnerHand ?? ["3♣", "4♣", "9♥"]
  );
  state.piles[`${left}-hand`].cardIds = take(
    position.leftHand ?? ["3♦", "4♦", "9♣"]
  );
  state.piles[`${right}-hand`].cardIds = take(
    position.rightHand ?? ["3♥", "4♥", "9♦"]
  );
  (position.melds ?? []).forEach((meld, i) => {
    state.piles[`${team}-meld-${i + 1}`].cardIds = take(meld);
  });
  (position.opponentMelds ?? []).forEach((meld, i) => {
    state.piles[`${opponents}-meld-${i + 1}`].cardIds = take(meld);
  });
  const deckTop = take(position.deck ?? []);
  const discard = position.discard ? take(position.discard) : null;
  const rest = [...free.values()].flat();
  state.piles["pozzetto-1"].cardIds = rest.splice(0, 11);
  if (!position.pozzettoTaken) {
    state.piles["pozzetto-2"].cardIds = rest.splice(0, 11);
  }
  if (discard) {
    state.piles.deck.cardIds = [...rest, ...deckTop];
    state.piles.discard.cardIds = discard;
  } else {
    const deckSize = position.deckSize ?? 20;
    state.piles.deck.cardIds = [
      ...rest.splice(0, Math.max(0, deckSize - deckTop.length)),
      ...deckTop,
    ];
    state.piles.discard.cardIds = rest;
  }

  const rulesState = rules(state);
  rulesState.turnPhase = position.turnPhase ?? "meld-or-discard";
  rulesState.hasTakenPozzetto = {
    ...rulesState.hasTakenPozzetto,
    [team]: position.pozzettoTaken ?? false,
  };
  if (position.pozzettoTaken) {
    rulesState.pozzettoPileByTeam = {
      ...rulesState.pozzettoPileByTeam,
      [team]: "pozzetto-2",
    };
  }
  if (position.totalScores) rulesState.totalScores = position.totalScores;

  const placed = (labels: string[]) => {
    const seen = new Map<string, number>();
    return labels.map((label) => {
      const n = seen.get(label) ?? 0;
      seen.set(label, n + 1);
      return placedByLabel.get(label)![n];
    });
  };
  return {
    state,
    seat,
    partner,
    left,
    right,
    team,
    opponents,
    ids: placed,
  };
}

export function move(
  state: GameState,
  playerId: string,
  fromPileId: string,
  toPileId: string,
  cardIds: number[]
) {
  const intent: ClientIntent = {
    type: "move",
    gameId: state.gameId,
    playerId,
    fromPileId,
    toPileId,
    ...(cardIds.length === 1 ? { cardId: cardIds[0] } : { cardIds }),
  } as ClientIntent;
  return stepIntent(state, [], intent);
}

export async function ok(step: ReturnType<typeof move>): Promise<GameState> {
  const result = await step;
  assert.ok(result.valid, JSON.stringify(result));
  return result.state;
}

/** `seat` draws the top card of the deck and discards its first card. */
export async function drawAndDiscard(state: GameState, seat: string) {
  const top = state.piles.deck.cardIds.at(-1)!;
  const drawn = await ok(move(state, seat, "deck", `${seat}-hand`, [top]));
  const first = drawn.piles[`${seat}-hand`].cardIds[0];
  return ok(move(drawn, seat, `${seat}-hand`, "discard", [first]));
}

/** `seat` takes the one-card discard pile and discards its first card. */
export async function takeSingleAndDiscard(state: GameState, seat: string) {
  const [top] = state.piles.discard.cardIds;
  const taken = await ok(move(state, seat, "discard", `${seat}-hand`, [top]));
  const first = taken.piles[`${seat}-hand`].cardIds[0];
  return ok(move(taken, seat, `${seat}-hand`, "discard", [first]));
}

export const labelsOf = (state: GameState, pileId: string) =>
  state.piles[pileId].cardIds.map((id) =>
    state.cards[id].rank === "JOKER" ? "Joker" : state.cards[id].label
  );

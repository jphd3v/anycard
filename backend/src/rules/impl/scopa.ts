// backend/src/rules/impl/scopa.ts

/**
 * Canonical Scopa rules (deterministic TypeScript implementation).
 *
 * 2-player Italian fishing game with:
 * - 40-card deck (A,2,3,4,5,6,7,J,Q,K in each suit)
 * - Capture by same rank or by sum of values; the player chooses among
 *   several possible captures
 * - Scopas when you clear the table
 * - Scoring: cards, coins (diamonds), settebello, primiera, scopas
 * - Hands are played until someone has 11 points and more than the other
 */

import type {
  GameRuleModule,
  GamePlugin,
  ValidationHints,
} from "../interface.js";
import type { ValidationState } from "../../validation-state.js";
import type {
  ActionGrid,
  ClientIntent,
  GameState,
  Scoreboard,
} from "../../../../shared/schemas.js";
import type {
  EngineEvent,
  ValidationResult,
} from "../../../../shared/validation.js";
import { formatCard, getSuitSymbol } from "../../util/card-notation.js";
import { createRandom, fisherYates, stringToSeed } from "../../util/random.js";
import { projectPilesAfterEvents, type ProjectedPiles } from "../util/piles.js";
import { gatherAllCards, distributeRoundRobin } from "../util/dealing.js";
import { points, seatNotes } from "../util/seat-status.js";
import { cardsOf, standingFromLead } from "../util/standing.js";
import {
  phrase,
  seatRef,
  seatText,
  type Text,
} from "../../../../shared/phrase.js";

/**
 * The shared place a card is played to when it captures. It holds the card
 * and what it takes only while they pass through to the player's won pile.
 */
const CAPTURE_PILE = "capture";

const TARGET_SCORE = 11;
const TAKE_ACTION_PREFIX = "take-";

type ScopaPhase = "dealing" | "playing" | "ended";

/**
 * A card on the capture place that can take more than one set of table
 * cards, waiting for its player to choose one.
 */
interface PendingCapture {
  cardId: number;
  options: number[][];
}

interface ScopaRulesState {
  hasDealt: boolean;
  /** Hands dealt so far; also the number of the hand in play. */
  dealNumber: number;
  phase: ScopaPhase;
  roundNumber: number;
  players: string[];
  lastCapturer: string | null;
  scopas: Record<string, number>;
  /** Points from the hands already finished. */
  scores: Record<string, number>;
  pending: PendingCapture | null;
  result: Text | null;
}

type SimpleCard = { id: number; rank: string; suit: string };

// --- Helpers ---

const CARD_VALUE: Record<string, number> = {
  A: 1,
  "2": 2,
  "3": 3,
  "4": 4,
  "5": 5,
  "6": 6,
  "7": 7,
  J: 8,
  Q: 9,
  K: 10,
};

const PRIMIERA_VALUE: Record<string, number> = {
  "7": 21,
  "6": 18,
  A: 16,
  "5": 15,
  "4": 14,
  "3": 13,
  "2": 12,
  J: 10,
  Q: 10,
  K: 10,
};

const SUITS: Array<"clubs" | "diamonds" | "hearts" | "spades"> = [
  "clubs",
  "diamonds",
  "hearts",
  "spades",
];

function getScopaRulesState(raw: unknown, players: string[]): ScopaRulesState {
  const base: ScopaRulesState = {
    hasDealt: false,
    dealNumber: 0,
    phase: "dealing",
    roundNumber: 1,
    players,
    lastCapturer: null,
    scopas: Object.fromEntries(players.map((p) => [p, 0])),
    scores: Object.fromEntries(players.map((p) => [p, 0])),
    pending: null,
    result: null,
  };

  if (!raw || typeof raw !== "object") return base;

  const obj = raw as Partial<ScopaRulesState>;
  const merged: ScopaRulesState = {
    hasDealt: obj.hasDealt ?? base.hasDealt,
    dealNumber: obj.dealNumber ?? base.dealNumber,
    phase: obj.phase ?? base.phase,
    roundNumber: obj.roundNumber ?? base.roundNumber,
    players:
      Array.isArray(obj.players) && obj.players.length > 0
        ? obj.players
        : base.players,
    lastCapturer: obj.lastCapturer ?? base.lastCapturer,
    scopas: { ...base.scopas, ...(obj.scopas ?? {}) },
    scores: { ...base.scores, ...(obj.scores ?? {}) },
    pending: obj.pending ?? base.pending,
    result: obj.result ?? base.result,
  };

  for (const p of merged.players) {
    if (typeof merged.scopas[p] !== "number") {
      merged.scopas[p] = 0;
    }
    if (typeof merged.scores[p] !== "number") {
      merged.scores[p] = 0;
    }
  }

  return merged;
}

function getOtherPlayer(current: string, players: string[]): string {
  const other = players.find((p) => p !== current);
  return other ?? current;
}

function cardValue(rank: string): number {
  return CARD_VALUE[rank] ?? 0;
}

function primieraValue(rank: string): number {
  return PRIMIERA_VALUE[rank] ?? 0;
}

function bestPrimieraBySuit(cards: SimpleCard[]): Record<string, number> {
  const bestBySuit: Record<string, number> = {
    clubs: 0,
    diamonds: 0,
    hearts: 0,
    spades: 0,
  };

  for (const c of cards) {
    const v = primieraValue(c.rank);
    if (v > bestBySuit[c.suit]) {
      bestBySuit[c.suit] = v;
    }
  }
  return bestBySuit;
}

/** The best prime, or 0 without a card of every suit: no prime at all. */
function computePrimiera(cards: SimpleCard[]): number {
  const bestBySuit = bestPrimieraBySuit(cards);
  if (SUITS.some((s) => bestBySuit[s] === 0)) return 0;
  return SUITS.reduce((sum, s) => sum + bestBySuit[s], 0);
}

/** The prime built so far, missing suits counting 0: a bot's progress. */
function partialPrimiera(cards: SimpleCard[]): number {
  const bestBySuit = bestPrimieraBySuit(cards);
  return SUITS.reduce((sum, s) => sum + bestBySuit[s], 0);
}

/**
 * A new hand shuffles all 40 cards and lays four on the table; a later round
 * of the same hand deals three each from what is left of the deck.
 */
function dealCards(
  state: ValidationState,
  rulesState: ScopaRulesState,
  newHand: boolean
): EngineEvent[] {
  const deck = state.piles["deck"];
  if (!deck || !deck.cards) {
    throw new Error("[scopa] No deck pile or deck.cards missing");
  }

  const players = dealOrder(rulesState);
  let cardIds = deck.cards.map((c) => c.id);
  const events: EngineEvent[] = [];

  if (newHand) {
    let tableValid = false;
    let seedIndex = state.moveIndex;

    // We don't have a shuffleAllCards version that takes a manual set of IDs,
    // and Scopa has this "max 3 kings on table" rule.
    // Let's implement it with a local loop for now, but still using our random utils.
    while (!tableValid) {
      const allCardIds = Object.keys(state.allCards)
        .map(Number)
        .sort((a, b) => a - b);
      const baseSeed = stringToSeed(state.seed || "SCOPA");
      const random = createRandom(baseSeed + rulesState.dealNumber + seedIndex);
      cardIds = fisherYates(allCardIds, random);

      const tableCardsCandidate = cardIds
        .slice(6, 10)
        .map((id) => state.allCards[id]);
      const kingCount = tableCardsCandidate.filter(
        (c) => c.rank === "K"
      ).length;

      if (kingCount < 3) {
        tableValid = true;
      } else {
        seedIndex++;
      }
    }

    const { events: dealEvents, nextIndex } = distributeRoundRobin(
      cardIds,
      players.map((p) => `${p}-hand`),
      3
    );
    events.push(...dealEvents);

    const tableCards = cardIds.slice(nextIndex, nextIndex + 4);
    events.push({
      type: "move-cards",
      fromPileId: "deck",
      toPileId: "table",
      cardIds: tableCards as [number, ...number[]],
    });
  } else {
    const { events: dealEvents } = distributeRoundRobin(
      cardIds,
      players.map((p) => `${p}-hand`),
      3
    );
    events.push(...dealEvents);
  }

  return events;
}

/**
 * Every set of table cards the played card may take, in table order. Cards
 * of its value come first: if any lies on the table only those may be taken,
 * one at a time; otherwise each set adding up to its value.
 */
function captureOptions(
  playedCard: SimpleCard,
  tableCards: SimpleCard[]
): number[][] {
  const target = cardValue(playedCard.rank);
  const equal = tableCards.filter((c) => cardValue(c.rank) === target);
  if (equal.length > 0) return equal.map((c) => [c.id]);

  const options: number[][] = [];
  function search(idx: number, chosen: SimpleCard[], sum: number) {
    if (sum === target) {
      options.push(chosen.map((c) => c.id));
      return;
    }
    if (sum > target || idx >= tableCards.length) return;
    const c = tableCards[idx];
    search(idx + 1, [...chosen, c], sum + cardValue(c.rank));
    search(idx + 1, chosen, sum);
  }
  search(0, [], 0);
  return options;
}

function leaderOf(rulesState: ScopaRulesState): string {
  const { players } = rulesState;
  const hand = Math.max(rulesState.dealNumber, 1);
  return players[(hand - 1) % players.length];
}

/** The non-dealer, who leads, gets the first card of each round of dealing. */
function dealOrder(rulesState: ScopaRulesState): string[] {
  const leader = leaderOf(rulesState);
  return [leader, ...rulesState.players.filter((p) => p !== leader)];
}

function takeActions(
  state: ValidationState,
  pending: PendingCapture
): ActionGrid {
  const cols = Math.min(pending.options.length, 3);
  return {
    rows: Math.ceil(pending.options.length / cols),
    cols,
    cells: pending.options.map((ids, index) => ({
      id: `${TAKE_ACTION_PREFIX}${index}`,
      label: ids
        .map((id) =>
          formatCard(state.allCards[id].rank, state.allCards[id].suit)
        )
        .join(" + "),
      enabled: true,
      row: Math.floor(index / cols),
      col: index % cols,
    })),
  };
}

const NO_ACTIONS: ActionGrid = { rows: 0, cols: 0, cells: [] };

type PerPlayerScore = {
  cards: number;
  coins: number;
  hasSettebello: boolean;
  primiera: number;
  scopas: number;
  basePoints: number;
  totalPoints: number;
};

function computeScores(
  projected: ProjectedPiles,
  rulesState: ScopaRulesState
): Record<string, PerPlayerScore> {
  const result: Record<string, PerPlayerScore> = {};
  const players = rulesState.players;

  for (const pid of players) {
    const won = projected[`${pid}-won`];
    const cards = won?.cards ?? [];

    const totalCards = cards.length;
    const coins = cards.filter((c) => c.suit === "diamonds").length;
    const hasSettebello = cards.some(
      (c) => c.suit === "diamonds" && c.rank === "7"
    );
    const prim = computePrimiera(cards);
    const scopas = rulesState.scopas[pid] ?? 0;

    result[pid] = {
      cards: totalCards,
      coins,
      hasSettebello,
      primiera: prim,
      scopas,
      basePoints: 0,
      totalPoints: 0,
    };
  }

  const cardCounts = players.map((p) => result[p].cards);
  const maxCards = Math.max(...cardCounts);
  if (maxCards > 0) {
    const winners = players.filter((p) => result[p].cards === maxCards);
    if (winners.length === 1) {
      result[winners[0]].basePoints += 1;
    }
  }

  const coinsCounts = players.map((p) => result[p].coins);
  const maxCoins = Math.max(...coinsCounts);
  if (maxCoins > 0) {
    const winners = players.filter((p) => result[p].coins === maxCoins);
    if (winners.length === 1) {
      result[winners[0]].basePoints += 1;
    }
  }

  const setteWinners = players.filter((p) => result[p].hasSettebello);
  if (setteWinners.length === 1) {
    result[setteWinners[0]].basePoints += 1;
  }

  const primValues = players.map((p) => result[p].primiera);
  const maxPrim = Math.max(...primValues);
  if (maxPrim > 0) {
    const winners = players.filter((p) => result[p].primiera === maxPrim);
    if (winners.length === 1) {
      result[winners[0]].basePoints += 1;
    }
  }

  for (const p of players) {
    result[p].totalPoints = result[p].basePoints + result[p].scopas;
  }

  return result;
}

function projectGamePiles(gameState: GameState): ProjectedPiles {
  return Object.fromEntries(
    Object.entries(gameState.piles).map(([id, pile]) => [
      id,
      {
        size: pile.cardIds.length,
        cards: pile.cardIds.flatMap((cardId) => gameState.cards[cardId] ?? []),
      },
    ])
  );
}

function buildScoreboard(
  projected: ProjectedPiles,
  rulesState: ScopaRulesState
): Scoreboard {
  const players = rulesState.players;
  const scores = computeScores(projected, rulesState);

  const rows = 8;
  const cols = players.length + 1;
  const cells: Scoreboard["cells"] = [];

  cells.push({ row: 0, col: 0, text: phrase("Category"), role: "header" });
  players.forEach((pid, idx) => {
    cells.push({
      row: 0,
      col: idx + 1,
      text: seatText(pid),
      role: "header",
      align: "center",
    });
  });

  const diamond = getSuitSymbol("diamonds");
  const categories: Array<{
    label: Text;
    value: (s: PerPlayerScore) => string;
  }> = [
    { label: phrase("Cards"), value: (s) => String(s.cards) },
    {
      label: phrase("Coins ({suit})", { suit: diamond }),
      value: (s) => String(s.coins),
    },
    {
      label: phrase("Settebello ({card})", { card: `7${diamond}` }),
      value: (s) => (s.hasSettebello ? "✓" : ""),
    },
    { label: phrase("Primiera"), value: (s) => String(s.primiera) },
    { label: phrase("Scopas"), value: (s) => String(s.scopas) },
    { label: phrase("Hand total"), value: (s) => String(s.totalPoints) },
  ];
  const gameScore = (pid: string) =>
    String((rulesState.scores[pid] ?? 0) + scores[pid].totalPoints);

  categories.forEach((category, rowIndex) => {
    const row = rowIndex + 1;
    const role = "body";

    cells.push({ row, col: 0, text: category.label, role });

    players.forEach((pid, idx) => {
      cells.push({
        row,
        col: idx + 1,
        text: category.value(scores[pid]),
        align: "center",
        role,
      });
    });
  });

  const totalRow = categories.length + 1;
  cells.push({
    row: totalRow,
    col: 0,
    text: phrase("Game score"),
    role: "total",
  });
  players.forEach((pid, idx) => {
    cells.push({
      row: totalRow,
      col: idx + 1,
      text: gameScore(pid),
      align: "center",
      role: "total",
    });
  });

  return {
    id: "scopa-main",
    title: phrase("Scopa score"),
    rows,
    cols,
    cells,
  };
}

function pointsText(n: number): Text {
  return n === 1 ? phrase("{n} point", { n }) : phrase("{n} points", { n });
}

/**
 * The seat with the most points once anyone has 11: level leaders, or no
 * one at 11 yet, play another hand.
 */
function matchWinner(scores: Record<string, number>): string | null {
  const best = Math.max(...Object.values(scores));
  if (best < TARGET_SCORE) return null;
  const leaders = Object.keys(scores).filter((p) => scores[p] === best);
  return leaders.length === 1 ? leaders[0] : null;
}

/** Who plays next, the next round of dealing or the hand's end, after a play. */
function finishPlay(
  state: ValidationState,
  playerId: string,
  engineEvents: EngineEvent[],
  rulesState: ScopaRulesState
): EngineEvent[] {
  const players = rulesState.players;
  let nextRulesState = rulesState;
  const nextPlayer: string | null = getOtherPlayer(playerId, players);

  const projected = projectPilesAfterEvents(state, engineEvents);
  const deckAfter = projected["deck"];
  const tableAfter = projected["table"];

  const deckEmpty = !deckAfter || deckAfter.size === 0;
  const handsEmpty = players.every(
    (p) => (projected[`${p}-hand`]?.size ?? 0) === 0
  );

  if (handsEmpty) {
    if (!deckEmpty) {
      engineEvents.push(...dealCards(state, nextRulesState, false));
      engineEvents.push({
        type: "set-current-player",
        player: nextPlayer,
      });

      nextRulesState = {
        ...nextRulesState,
        phase: "playing",
      };

      const projectedAfterDeal = projectPilesAfterEvents(state, engineEvents);
      const sb = buildScoreboard(projectedAfterDeal, nextRulesState);
      engineEvents.push({
        type: "set-scoreboards",
        scoreboards: [sb],
      });
    } else {
      const lastCapturer = nextRulesState.lastCapturer;
      const table = tableAfter;

      if (lastCapturer && table && table.size > 0 && table.cardIds) {
        engineEvents.push({
          type: "move-cards",
          fromPileId: "table",
          toPileId: `${lastCapturer}-won`,
          cardIds: [...table.cardIds] as [number, ...number[]],
        });
      }

      const finalProjected = projectPilesAfterEvents(state, engineEvents);
      const handScores = computeScores(finalProjected, nextRulesState);
      const sb = buildScoreboard(finalProjected, nextRulesState);
      const scores = Object.fromEntries(
        players.map((p) => [
          p,
          (nextRulesState.scores[p] ?? 0) + handScores[p].totalPoints,
        ])
      );
      const [first, second] = players;
      const winner = matchWinner(scores);
      nextRulesState = {
        ...nextRulesState,
        scores,
        // Counted in the scores now; the next hand starts its own.
        scopas: Object.fromEntries(players.map((p) => [p, 0])),
        result: phrase(
          "Hand {hand} result: {p1} {s1} (total {t1}), {p2} {s2} (total {t2}).",
          {
            hand: nextRulesState.dealNumber,
            p1: first,
            s1: pointsText(handScores[first].totalPoints),
            t1: scores[first],
            p2: second,
            s2: pointsText(handScores[second].totalPoints),
            t2: scores[second],
          }
        ),
        phase: winner ? "ended" : "dealing",
        hasDealt: false,
      };

      engineEvents.push({
        type: "set-scoreboards",
        scoreboards: [sb],
      });

      // Between hands the cards stay where they lie until the next deal
      // gathers them.
      if (winner) {
        engineEvents.push({
          type: "set-winner",
          winner,
        });
        engineEvents.push(
          ...gatherAllCards(state, { previousEvents: engineEvents })
        );
      }

      for (const player of players) {
        engineEvents.push({
          type: "set-pile-visibility",
          pileId: `${player}-hand`,
          visibility: "owner",
        });
      }
    }
  } else {
    const sb = buildScoreboard(projected, nextRulesState);
    engineEvents.push({
      type: "set-scoreboards",
      scoreboards: [sb],
    });

    engineEvents.push({
      type: "set-current-player",
      player: nextPlayer,
    });
  }

  engineEvents.push({
    type: "set-rules-state",
    rulesState: { ...nextRulesState },
  });
  return engineEvents;
}

/**
 * The played card, already on the capture place, takes the chosen table
 * cards; all go to the player's won pile. Clearing the table is a Scopa,
 * except with the hand's very last card.
 */
function takeCards(
  state: ValidationState,
  playerId: string,
  playedId: number,
  capturedIds: number[],
  engineEvents: EngineEvent[],
  rulesState: ScopaRulesState
): ScopaRulesState {
  engineEvents.push({
    type: "move-cards",
    fromPileId: "table",
    toPileId: CAPTURE_PILE,
    cardIds: capturedIds as [number, ...number[]],
  });
  engineEvents.push({
    type: "move-cards",
    fromPileId: CAPTURE_PILE,
    toPileId: `${playerId}-won`,
    cardIds: [playedId, ...capturedIds],
  });

  let next: ScopaRulesState = {
    ...rulesState,
    lastCapturer: playerId,
    pending: null,
  };

  const projected = projectPilesAfterEvents(state, engineEvents);
  const tableEmpty = (projected["table"]?.size ?? 0) === 0;
  const isLastCard =
    (projected["deck"]?.size ?? 0) === 0 &&
    rulesState.players.every((p) => (projected[`${p}-hand`]?.size ?? 0) === 0);

  if (tableEmpty && !isLastCard) {
    engineEvents.push({
      type: "announce",
      text: phrase("Scopa by {player}!", {
        player: seatRef(playerId),
      }),
      anchor: { type: "pile", pileId: "table" },
    });
    next = {
      ...next,
      scopas: {
        ...next.scopas,
        [playerId]: (next.scopas[playerId] ?? 0) + 1,
      },
    };
  }
  return next;
}

function seatsOf(state: ValidationState): string[] {
  return state.piles
    ? Object.keys(state.piles)
        .filter((id) => id.endsWith("-hand"))
        .map((id) => id.replace("-hand", ""))
    : ["P1", "P2"];
}

const scopaRules: GameRuleModule = {
  evaluateForSeat(state, seat) {
    // The cards go back to the deck as the game ends, so only the winner
    // tells how a finished game stands.
    if (state.winner) return state.winner === seat ? 1 : 0;
    const players = state.players.map((player) => player.id);
    const rulesState = getScopaRulesState(state.rulesState, players);
    // Points from finished hands, scopas and the settebello count whole; the
    // majorities for cards (of 40), coins (of 10) and primiera (best 84)
    // count a share, so each capture moves the standing before the hand
    // decides them.
    const worth = (pid: string) => {
      if (!rulesState.hasDealt) return rulesState.scores[pid] ?? 0;
      const won = cardsOf(state, `${pid}-won`);
      return (
        (rulesState.scores[pid] ?? 0) +
        (rulesState.scopas[pid] ?? 0) +
        won.length / 21 +
        won.filter((card) => card.suit === "diamonds").length / 6 +
        (won.some((card) => card.suit === "diamonds" && card.rank === "7")
          ? 1
          : 0) +
        partialPrimiera(won) / 84
      );
    };
    const best = Math.max(...players.filter((pid) => pid !== seat).map(worth));
    return standingFromLead(worth(seat) - best, 2);
  },

  deriveSeatStatusForView(gameState) {
    const seatIds = gameState.players.map((player) => player.id);
    const rulesState = getScopaRulesState(gameState.rulesState, seatIds);
    const scores = computeScores(projectGamePiles(gameState), rulesState);
    // Once a hand is over its points are in the running scores.
    const inHand = rulesState.hasDealt;
    return seatNotes(seatIds, (seatId) =>
      points(
        (rulesState.scores[seatId] ?? 0) +
          (inHand ? (scores[seatId]?.totalPoints ?? 0) : 0)
      )
    );
  },

  deriveTurnPromptForView(gameState) {
    const seatIds = gameState.players.map((player) => player.id);
    const rulesState = getScopaRulesState(gameState.rulesState, seatIds);
    return rulesState.pending ? phrase("choose which cards to take") : null;
  },

  listLegalIntentsForPlayer(
    state: ValidationState,
    playerId: string
  ): ClientIntent[] {
    const intents: ClientIntent[] = [];
    const rulesState = getScopaRulesState(state.rulesState, seatsOf(state));
    const gameId = state.gameId;

    if (!rulesState.hasDealt) {
      intents.push({
        type: "action",
        gameId,
        playerId,
        action: "start-game",
      });
      return intents;
    }

    if (rulesState.phase === "ended") {
      return intents;
    }

    if (!state.currentPlayer || state.currentPlayer !== playerId) {
      return intents;
    }

    if (rulesState.pending) {
      return rulesState.pending.options.map((_, index) => ({
        type: "action",
        gameId,
        playerId,
        action: `${TAKE_ACTION_PREFIX}${index}`,
      }));
    }

    const playerHandPileId = `${playerId}-hand`;
    const playerHand = state.piles[playerHandPileId];
    const tablePile = state.piles["table"];

    if (!playerHand || !tablePile) {
      return intents;
    }

    for (const card of playerHand.cards ?? []) {
      const candidates: ClientIntent[] = [
        {
          type: "move",
          gameId,
          playerId,
          fromPileId: playerHandPileId,
          toPileId: CAPTURE_PILE,
          cardId: card.id,
        },
        {
          type: "move",
          gameId,
          playerId,
          fromPileId: playerHandPileId,
          toPileId: "table",
          cardId: card.id,
        },
      ];

      for (const c of candidates) {
        if (this.validate(state, c).valid) {
          intents.push(c);
        }
      }
    }

    return intents;
  },

  validate(state: ValidationState, intent: ClientIntent): ValidationResult {
    const players = seatsOf(state);
    const rulesState = getScopaRulesState(state.rulesState, players);
    const engineEvents: EngineEvent[] = [];

    if (!rulesState.hasDealt) {
      if (intent.type !== "action" || intent.action !== "start-game") {
        return {
          valid: false,
          reason: phrase(
            "The cards haven't been dealt yet. Press Start game to begin."
          ),
          engineEvents: [],
        };
      }

      engineEvents.push(...gatherAllCards(state));

      const nextRulesState: ScopaRulesState = {
        ...rulesState,
        hasDealt: true,
        dealNumber: rulesState.dealNumber + 1,
        phase: "playing",
        lastCapturer: null,
        pending: null,
        scopas: Object.fromEntries(rulesState.players.map((p) => [p, 0])),
      };

      engineEvents.push({
        type: "set-rules-state",
        rulesState: nextRulesState,
      });

      engineEvents.push(...dealCards(state, nextRulesState, true));

      engineEvents.push({
        type: "set-current-player",
        player: leaderOf(nextRulesState),
      });

      const projected = projectPilesAfterEvents(state, engineEvents);
      engineEvents.push({
        type: "set-scoreboards",
        scoreboards: [buildScoreboard(projected, nextRulesState)],
      });

      return { valid: true, engineEvents };
    }

    if (rulesState.phase === "ended") {
      return {
        valid: false,
        reason: phrase("The game is over."),
        engineEvents: [],
      };
    }

    const playerId = intent.playerId;
    if (!playerId || !players.includes(playerId)) {
      return {
        valid: false,
        reason: phrase("You aren't playing in this game."),
        engineEvents: [],
      };
    }

    if (state.currentPlayer && state.currentPlayer !== playerId) {
      return {
        valid: false,
        reason: phrase("It's not your turn yet."),
        engineEvents: [],
      };
    }

    const pending = rulesState.pending;
    if (pending) {
      const index =
        intent.type === "action" && intent.action.startsWith(TAKE_ACTION_PREFIX)
          ? Number(intent.action.slice(TAKE_ACTION_PREFIX.length))
          : NaN;
      const chosen = pending.options[index];
      if (!chosen) {
        return {
          valid: false,
          reason: phrase("Choose which cards to take with the buttons."),
          engineEvents: [],
        };
      }
      const next = takeCards(
        state,
        playerId,
        pending.cardId,
        chosen,
        engineEvents,
        rulesState
      );
      engineEvents.push({ type: "set-actions", actions: NO_ACTIONS });
      return {
        valid: true,
        engineEvents: finishPlay(state, playerId, engineEvents, next),
      };
    }

    if (intent.type !== "move") {
      return {
        valid: false,
        reason: phrase("In Scopa you only play cards from your hand."),
        engineEvents: [],
      };
    }

    const isTrail = intent.toPileId === "table";
    // A card played to the capture place captures. Games saved before it
    // existed captured by playing to the player's own won pile.
    const isCaptureAttempt =
      intent.toPileId === CAPTURE_PILE || intent.toPileId === `${playerId}-won`;

    if (
      intent.fromPileId !== `${playerId}-hand` ||
      (!isTrail && !isCaptureAttempt)
    ) {
      return {
        valid: false,
        reason: phrase(
          "Play a card from your hand to the table, or to Capture to take cards with it."
        ),
        engineEvents: [],
      };
    }

    const handPile = state.piles[`${playerId}-hand`];
    const tablePile = state.piles["table"];

    if (!handPile || !handPile.cards || !tablePile || !tablePile.cards) {
      return {
        valid: false,
        reason: phrase("That isn't possible right now."),
        engineEvents: [],
      };
    }

    // Engine guarantees card exists in source pile
    const played = handPile.cards.find((c) => c.id === intent.cardId)!;
    const options = captureOptions(played, tablePile.cards);
    const isCapture = options.length > 0;

    if (isCapture && isTrail) {
      return {
        valid: false,
        reason: phrase(
          "This card can take cards on the table, so it must: play it to Capture."
        ),
        engineEvents: [],
      };
    }
    if (!isCapture && isCaptureAttempt) {
      return {
        valid: false,
        reason: phrase(
          "This card takes nothing on the table. Play it to the table."
        ),
        engineEvents: [],
      };
    }

    if (!isCapture) {
      engineEvents.push({
        type: "move-cards",
        fromPileId: `${playerId}-hand`,
        toPileId: "table",
        cardIds: [played.id],
      });
      return {
        valid: true,
        engineEvents: finishPlay(state, playerId, engineEvents, rulesState),
      };
    }

    // Laid face up on the capture place, so everyone sees the card that
    // captures, and the cards it takes join it there before all go to the
    // player's won pile.
    engineEvents.push({
      type: "move-cards",
      fromPileId: `${playerId}-hand`,
      toPileId: CAPTURE_PILE,
      cardIds: [played.id],
    });

    if (options.length > 1) {
      const nextPending: PendingCapture = { cardId: played.id, options };
      engineEvents.push({
        type: "set-rules-state",
        rulesState: { ...rulesState, pending: nextPending },
      });
      engineEvents.push({
        type: "set-actions",
        actions: takeActions(state, nextPending),
      });
      return { valid: true, engineEvents };
    }

    const next = takeCards(
      state,
      playerId,
      played.id,
      options[0],
      engineEvents,
      rulesState
    );
    return {
      valid: true,
      engineEvents: finishPlay(state, playerId, engineEvents, next),
    };
  },
};

export const scopaPlugin: GamePlugin = {
  id: "scopa",
  ruleModule: scopaRules,
  validationHints: {
    sharedPileIds: ["table", "deck", CAPTURE_PILE],
  } satisfies ValidationHints,
};

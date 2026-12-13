/**
 * Canonical Briscola rules (deterministic TypeScript implementation).
 *
 * 2-player Italian trick-taking game with:
 * - 40-card deck (A,2,3,4,5,6,7,J,Q,K in each suit)
 * - Briscola (trump) suit determined by flipped card
 * - Point scoring: A=11, 3=10, K=4, Q=3, J=2
 * - Highest card in lead suit wins, or highest briscola
 */

import { collectTrick, plainTrickWinner } from "../util/tricks.js";
import type {
  GameRuleModule,
  GamePlugin,
  ValidationHints,
} from "../interface.js";
import type { ValidationState } from "../../validation-state.js";
import type { ClientIntent, Scoreboard } from "../../../../shared/schemas.js";
import type {
  EngineEvent,
  ValidationResult,
} from "../../../../shared/validation.js";
import { getSuitSymbol } from "../../util/card-notation.js";
import {
  markUnused,
  projectPilesAfterEvents,
  type ProjectedPiles,
} from "../util/piles.js";
import {
  gatherAllCards,
  shuffleAllCards,
  distributeRoundRobin,
} from "../util/dealing.js";
import { points, seatNotes } from "../util/seat-status.js";
import { cardsOf, standingFromLead } from "../util/standing.js";
import {
  phrase,
  seatRef,
  seatText,
  type Text,
} from "../../../../shared/phrase.js";

type BriscolaPhase = "deal" | "playing" | "ended";

interface BriscolaRulesState {
  hasDealt: boolean;
  dealNumber: number;
  phase: BriscolaPhase;
  roundNumber: number;
  players: string[];
  briscolaSuit: string | null;
  result: Text | null;
  currentTrick: Array<{ cardId: number; playedBy: string }> | null;
}

type SimpleCard = { id: number; rank: string; suit: string };

// --- Helpers ---

const CARD_POINTS: Record<string, number> = {
  A: 11,
  "3": 10,
  K: 4,
  Q: 3,
  J: 2,
  "2": 0,
  "4": 0,
  "5": 0,
  "6": 0,
  "7": 0,
};

const CARD_RANK_VALUES: Record<string, number> = {
  A: 11,
  "3": 10,
  K: 9,
  Q: 8,
  J: 7,
  "7": 6,
  "6": 5,
  "5": 4,
  "4": 3,
  "2": 2,
};

function getBriscolaRulesState(
  raw: unknown,
  players: string[]
): BriscolaRulesState {
  const base: BriscolaRulesState = {
    hasDealt: false,
    dealNumber: 0,
    phase: "deal",
    roundNumber: 1,
    players,
    briscolaSuit: null,
    result: null,
    currentTrick: null,
  };

  if (!raw || typeof raw !== "object") return base;

  const obj = raw as Partial<BriscolaRulesState>;

  return {
    hasDealt: obj.hasDealt ?? base.hasDealt,
    dealNumber: obj.dealNumber ?? base.dealNumber,
    phase: obj.phase ?? base.phase,
    roundNumber: obj.roundNumber ?? base.roundNumber,
    players:
      Array.isArray(obj.players) && obj.players.length > 0
        ? obj.players
        : base.players,
    briscolaSuit: obj.briscolaSuit ?? base.briscolaSuit,
    result: obj.result ?? base.result,
    currentTrick: obj.currentTrick ?? base.currentTrick,
  };
}

/** "1 point", "0 points": unlike `points`, zero is spelled out. */
const pointCount = (n: number): Text =>
  n === 1 ? phrase("{n} point", { n }) : phrase("{n} points", { n });

function getOtherPlayer(current: string, players: string[]): string {
  const other = players.find((p) => p !== current);
  return other ?? current;
}

function cardPoints(rank: string): number {
  return CARD_POINTS[rank] ?? 0;
}

function cardRankValue(rank: string): number {
  return CARD_RANK_VALUES[rank] ?? 0;
}

// Compute scores
function computeScores(
  projected: ProjectedPiles,
  rulesState: BriscolaRulesState
): Record<string, { points: number; cards: number }> {
  const result: Record<string, { points: number; cards: number }> = {};
  const players = rulesState.players;

  for (const pid of players) {
    const won = projected[`${pid}-won`];
    const cards = won?.cards ?? [];

    let totalPoints = 0;
    for (const card of cards) {
      totalPoints += cardPoints(card.rank);
    }

    result[pid] = {
      points: totalPoints,
      cards: cards.length,
    };
  }

  return result;
}

function buildScoreboard(
  projected: ProjectedPiles,
  rulesState: BriscolaRulesState
): Scoreboard {
  const players = rulesState.players;
  const scores = computeScores(projected, rulesState);

  const rows = players.length + 2;
  const cols = 3;
  const cells: Scoreboard["cells"] = [];

  // Headers
  cells.push({
    row: 0,
    col: 0,
    text: phrase("Player"),
    role: "header",
    align: "left",
  });
  cells.push({
    row: 0,
    col: 1,
    text: phrase("Points"),
    role: "header",
    align: "right",
  });
  cells.push({
    row: 0,
    col: 2,
    text: phrase("Cards"),
    role: "header",
    align: "right",
  });

  // Player rows
  players.forEach((pid, index) => {
    const s = scores[pid];
    cells.push({
      row: index + 1,
      col: 0,
      text: seatText(pid),
      role: "header",
      align: "left",
    });
    cells.push({
      row: index + 1,
      col: 1,
      text: String(s.points),
      align: "right",
    });
    cells.push({
      row: index + 1,
      col: 2,
      text: String(s.cards),
      align: "right",
    });
  });

  // Briscola row
  const briscolaText = rulesState.briscolaSuit
    ? getSuitSymbol(rulesState.briscolaSuit)
    : phrase("None");
  cells.push({
    row: rows - 1,
    col: 0,
    text: phrase("Trump Suit"),
    role: "header",
    align: "left",
  });
  cells.push({
    row: rows - 1,
    col: 1,
    text: briscolaText,
    colspan: 2,
    align: "center",
  });

  return {
    id: "briscola-main",
    title: phrase("Briscola score"),
    rows,
    cols,
    cells,
  };
}

function determineWinner(
  projected: ProjectedPiles,
  rulesState: BriscolaRulesState
): string | null {
  const scores = computeScores(projected, rulesState);
  const players = rulesState.players;

  if (players.length !== 2) return null;

  const [p1, p2] = players;
  const s1 = scores[p1].points;
  const s2 = scores[p2].points;

  if (s1 > s2) return p1;
  if (s2 > s1) return p2;
  return null; // Tie
}

// Redo drawCardsToRefill for clarity and correctness
function refillHands(
  projectedAfterTrick: ProjectedPiles,
  rulesState: BriscolaRulesState,
  winnerId: string
): EngineEvent[] {
  const events: EngineEvent[] = [];
  const players = rulesState.players;
  const loserId = getOtherPlayer(winnerId, players);

  const deck = projectedAfterTrick["deck"];
  const briscolaPile = projectedAfterTrick["briscola"];

  if (!deck || !briscolaPile) return events;

  // Draw for winner
  if (deck.cardIds && deck.cardIds.length > 0) {
    const cardId = deck.cardIds[deck.cardIds.length - 1];
    events.push({
      type: "move-cards",
      fromPileId: "deck",
      toPileId: `${winnerId}-hand`,
      cardIds: [cardId],
    });
    deck.cardIds.pop();
    deck.size--;
  } else if (briscolaPile.cardIds && briscolaPile.cardIds.length > 0) {
    const cardId = briscolaPile.cardIds[0];
    events.push({
      type: "move-cards",
      fromPileId: "briscola",
      toPileId: `${winnerId}-hand`,
      cardIds: [cardId],
    });
    briscolaPile.cardIds.shift();
    briscolaPile.size--;
  }

  // Draw for loser
  if (deck.cardIds && deck.cardIds.length > 0) {
    const cardId = deck.cardIds[deck.cardIds.length - 1];
    events.push({
      type: "move-cards",
      fromPileId: "deck",
      toPileId: `${loserId}-hand`,
      cardIds: [cardId],
    });
    deck.cardIds.pop();
    deck.size--;
  } else if (briscolaPile.cardIds && briscolaPile.cardIds.length > 0) {
    const cardId = briscolaPile.cardIds[0];
    events.push({
      type: "move-cards",
      fromPileId: "briscola",
      toPileId: `${loserId}-hand`,
      cardIds: [cardId],
    });
    briscolaPile.cardIds.shift();
    briscolaPile.size--;
  }

  return events;
}

export const briscolaRules: GameRuleModule = {
  evaluateForSeat(state, seat) {
    // The deal is the game: card points taken so far, of the 120.
    const worth = (pid: string) =>
      cardsOf(state, `${pid}-won`).reduce(
        (sum, card) => sum + cardPoints(card.rank),
        0
      );
    const others = state.players
      .map((player) => player.id)
      .filter((pid) => pid !== seat);
    const best = Math.max(...others.map(worth));
    return standingFromLead(worth(seat) - best, 20);
  },

  deriveSeatStatusForView(gameState) {
    return seatNotes(
      gameState.players.map((player) => player.id),
      (seatId) => {
        const won = gameState.piles[`${seatId}-won`]?.cardIds ?? [];
        const total = won.reduce(
          (sum, cardId) =>
            sum + cardPoints(gameState.cards[cardId]?.rank ?? ""),
          0
        );
        return points(total);
      }
    );
  },

  listLegalIntentsForPlayer(
    state: ValidationState,
    playerId: string
  ): ClientIntent[] {
    const intents: ClientIntent[] = [];
    const players = state.piles
      ? Object.keys(state.piles)
          .filter((id) => id.endsWith("-hand"))
          .map((id) => id.replace("-hand", ""))
      : ["P1", "P2"];

    const rulesState = getBriscolaRulesState(state.rulesState, players);
    const gameId = state.gameId;

    // If not dealt yet, allow start action
    if (!rulesState.hasDealt) {
      intents.push({
        type: "action",
        gameId,
        playerId,
        action: "start-game",
      });
      return intents;
    }

    // If game is ended, no legal moves
    if (rulesState.phase === "ended") {
      return intents;
    }

    // Check it's current player's turn
    if (!state.currentPlayer || state.currentPlayer !== playerId) {
      return intents;
    }

    const playerHandPileId = `${playerId}-hand`;
    const playerHand = state.piles[playerHandPileId];

    if (!playerHand || !playerHand.cards) {
      return intents;
    }

    // For each card in player's hand, generate possible moves to trick pile
    for (const card of playerHand.cards) {
      const candidate: ClientIntent = {
        type: "move",
        gameId,
        playerId,
        fromPileId: playerHandPileId,
        toPileId: "trick",
        cardId: card.id,
      };
      if (this.validate(state, candidate).valid) {
        intents.push(candidate);
      }
    }

    return intents;
  },

  deriveDisplay(state: ValidationState) {
    const players = Object.keys(state.piles)
      .filter((id) => id.endsWith("-hand"))
      .map((id) => id.replace("-hand", ""));
    const rulesState = getBriscolaRulesState(state.rulesState, players);
    return {
      actions: { rows: 0, cols: 0, cells: [] },
      scoreboards: [
        buildScoreboard(projectPilesAfterEvents(state, []), rulesState),
      ],
    };
  },

  validate(state: ValidationState, intent: ClientIntent): ValidationResult {
    const players = state.piles
      ? Object.keys(state.piles)
          .filter((id) => id.endsWith("-hand"))
          .map((id) => id.replace("-hand", ""))
      : ["P1", "P2"];

    const rulesState = getBriscolaRulesState(state.rulesState, players);
    const engineEvents: EngineEvent[] = [];
    let nextRulesState: BriscolaRulesState = { ...rulesState };

    // Before dealing has been performed, only the "start-game" action is valid.
    if (!rulesState.hasDealt) {
      if (intent.type !== "action" || intent.action !== "start-game") {
        return {
          valid: false,
          reason: phrase("The cards haven't been dealt yet."),
          engineEvents: [],
        };
      }

      const nextDealNumber = rulesState.dealNumber + 1;

      // Gather all cards back to deck explicitly (avoid using 'any')
      engineEvents.push(
        ...gatherAllCards(state, { previousEvents: engineEvents })
      );

      // SHUFFLE all cards deterministically
      const shuffledCardIds = shuffleAllCards(
        state,
        nextDealNumber,
        "BRISCOLA",
        { useCurrentDeckIfFull: false }
      );

      nextRulesState = {
        ...rulesState,
        hasDealt: true,
        dealNumber: nextDealNumber,
        phase: "playing",
        currentTrick: null,
      };

      // Deal from the shuffled deck directly (Option A)
      const players = nextRulesState.players;
      const { events: dealEvents, nextIndex: afterDealIdx } =
        distributeRoundRobin(
          shuffledCardIds,
          players.map((p) => `${p}-hand`),
          3
        );
      engineEvents.push(...dealEvents);

      // Flip next card as briscola
      const briscolaCardId = shuffledCardIds[afterDealIdx];
      engineEvents.push({
        type: "move-cards",
        fromPileId: "deck",
        toPileId: "briscola",
        cardIds: [briscolaCardId],
      });
      if (state.pileProperties?.briscola?.unused) {
        engineEvents.push(markUnused(state, ["briscola"], false));
      }

      // Determine briscola suit from the flipped card
      const briscolaCard = state.allCards[briscolaCardId];
      nextRulesState.briscolaSuit = briscolaCard?.suit ?? null;

      // First player to act: take the first configured player (defaults to P1)
      const firstPlayer = rulesState.players[0] ?? null;
      engineEvents.push({
        type: "set-current-player",
        player: firstPlayer,
      });

      engineEvents.push({
        type: "set-rules-state",
        rulesState: nextRulesState,
      });

      return { valid: true, engineEvents };
    }

    // From here on, the game has been dealt.
    if (rulesState.phase === "ended") {
      return {
        valid: false,
        reason: phrase("The game is over."),
        engineEvents: [],
      };
    }

    if (intent.type !== "move") {
      return {
        valid: false,
        reason: phrase("Play a card from your hand onto the trick."),
        engineEvents: [],
      };
    }

    // Basic ownership checks
    const playerId = intent.playerId;
    if (!playerId || !players.includes(playerId)) {
      return {
        valid: false,
        reason: phrase("Only the two players at the table can play."),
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

    if (
      intent.fromPileId !== `${playerId}-hand` ||
      intent.toPileId !== "trick"
    ) {
      return {
        valid: false,
        reason: phrase("Play a card from your hand onto the trick."),
        engineEvents: [],
      };
    }

    const handPile = state.piles[`${playerId}-hand`];
    if (!handPile || !handPile.cards) {
      return {
        valid: false,
        reason: phrase("That isn't possible right now."),
        engineEvents: [],
      };
    }

    // Engine guarantees cardId is defined for move intents
    const cardId = intent.cardId!;

    // Engine guarantees card exists in source pile
    const played = handPile.cards.find((c) => c.id === cardId)!;

    // Always move played card hand -> trick first
    engineEvents.push({
      type: "move-cards",
      fromPileId: `${playerId}-hand`,
      toPileId: "trick",
      cardIds: [cardId],
    });

    // Create the array with proper typing
    const playedCard: SimpleCard & { playedBy?: string | null } = {
      ...played,
      playedBy: playerId,
    };

    // Use rulesState.currentTrick to reconstruct trick cards
    const trickCardsFromState = (rulesState.currentTrick ?? [])
      .map((entry) => {
        const card = state.allCards[entry.cardId];
        return card ? { ...card, playedBy: entry.playedBy } : null;
      })
      .filter((c): c is SimpleCard & { playedBy: string } => c !== null);

    const trickCardsAfterMove = [...trickCardsFromState, playedCard];

    // If this completes the trick (2 cards), determine winner
    if (trickCardsAfterMove.length === 2) {
      const winner =
        plainTrickWinner(
          trickCardsAfterMove.map((card) => ({
            player: card.playedBy ?? "",
            rank: card.rank,
            suit: card.suit,
            cardId: card.id,
          })),
          cardRankValue,
          rulesState.briscolaSuit
        )?.player ?? "";

      engineEvents.push({
        type: "announce",
        text: phrase("{player} takes the trick.", { player: seatRef(winner) }),
        anchor: { type: "pile", pileId: "trick" },
      });

      // The trick's cards go to the winner's won pile.
      engineEvents.push(
        ...collectTrick({
          state,
          toPileId: `${winner}-won`,
          cardIds: trickCardsAfterMove.map((c) => c.id),
          captioned: false,
          trickPileId: "trick",
        })
      );

      // Winner of the trick leads the next trick
      const nextPlayer: string | null = winner;

      // Reset current trick since it's completed
      nextRulesState.currentTrick = null;

      // Draw logic
      let projected = projectPilesAfterEvents(state, engineEvents);
      const drawEvents = refillHands(projected, nextRulesState, winner);
      if (drawEvents.length > 0) {
        engineEvents.push(...drawEvents);
        projected = projectPilesAfterEvents(state, engineEvents);
      }
      // The turned-up briscola is the last card drawn; its place stays empty
      // for the rest of the hand.
      if (
        projected["briscola"]?.size === 0 &&
        !state.pileProperties?.briscola?.unused
      ) {
        engineEvents.push(markUnused(state, ["briscola"], true));
      }

      // Check if game is ended (both hands are now empty)
      const p1Hand = projected["P1-hand"];
      const p2Hand = projected["P2-hand"];
      const bothHandsEmpty =
        (!p1Hand || p1Hand.size === 0) && (!p2Hand || p2Hand.size === 0);

      if (bothHandsEmpty) {
        // End game - calculate final scores
        const finalScores = computeScores(projected, nextRulesState);
        const [first, second] = players;
        nextRulesState.result = phrase(
          "Hand {hand}: {first} {firstPoints}, {second} {secondPoints}.",
          {
            hand: nextRulesState.dealNumber,
            first,
            firstPoints: pointCount(finalScores[first].points),
            second,
            secondPoints: pointCount(finalScores[second].points),
          }
        );
        nextRulesState.phase = "ended";
        nextRulesState.hasDealt = false; // trigger next round overlay

        // 60 each is a draw, not a reason to deal again.
        const winnerId = determineWinner(projected, nextRulesState);
        engineEvents.push(
          winnerId
            ? { type: "set-winner", winner: winnerId }
            : { type: "set-winner", winner: null, outcome: { kind: "tie" } }
        );
      } else {
        // Continue playing
        engineEvents.push({
          type: "set-current-player",
          player: nextPlayer,
        });
      }
    } else {
      // Trick not complete yet, wait for opponent
      const nextPlayer: string | null = getOtherPlayer(playerId, players);
      engineEvents.push({
        type: "set-current-player",
        player: nextPlayer,
      });

      nextRulesState.currentTrick = [
        ...(rulesState.currentTrick || []),
        { cardId: intent.cardId!, playedBy: playerId },
      ];
    }

    engineEvents.push({
      type: "set-rules-state",
      rulesState: nextRulesState,
    });

    return { valid: true, engineEvents };
  },
};

export const briscolaPlugin: GamePlugin = {
  id: "briscola",
  ruleModule: briscolaRules,
  validationHints: {
    // We need to see trick contents for winner determination
    // and deck for initial dealing
    sharedPileIds: ["trick", "briscola", "deck"],
  } satisfies ValidationHints,
};

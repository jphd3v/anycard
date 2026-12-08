import type { GamePlugin, GameRuleModule } from "../interface.js";
import type { ValidationState } from "../../validation-state.js";
import type { ClientIntent, Scoreboard } from "../../../../shared/schemas.js";
import type {
  EngineEvent,
  ValidationResult,
} from "../../../../shared/validation.js";
import { gatherAllCards, shuffleAllCards } from "../util/dealing.js";
import { projectPilesAfterEvents } from "../util/piles.js";
import { points, seatNotes } from "../util/seat-status.js";
import { emptyReady, pressReady, readyGrid } from "../util/ready.js";
import { phrase, seatText } from "../../../../shared/phrase.js";
import { cardsOf, standingFromLead } from "../util/standing.js";

const MAX_DEALS = 9;
const DEAL_POSITIONS = [
  "far-left",
  "far-right",
  "near-left",
  "near-right",
] as const;

type TurnPhase = "turn" | "drawn";
type DrawSource = "stock" | "discard" | null;
type RoundPhase = "deal" | "peek" | "play";

interface GolfRulesState {
  players: string[];
  hasDealt: boolean;
  dealNumber: number;
  dealerIndex: number;
  phase: RoundPhase;
  firstPlayer: string | null;
  turnPhase: TurnPhase;
  drawnFrom: DrawSource;
  knockedBy: string | null;
  finalTurnsRemaining: number;
  peekReady: Record<string, boolean>;
  scores: Record<string, number>;
  lastHandScores: Record<string, number>;
}

const CARD_VALUES: Record<string, number> = {
  A: 1,
  "2": 2,
  "3": 3,
  "4": 4,
  "5": 5,
  "6": 6,
  "7": 7,
  "8": 8,
  "9": 9,
  "10": 10,
  J: 10,
  Q: 10,
  K: 0,
};

function getPlayers(state: ValidationState): string[] {
  if (state.players && state.players.length > 0) {
    return state.players.map((p) => p.id);
  }
  return ["P1", "P2"];
}

function normalizeScores(
  value: unknown,
  players: string[],
  fallback: Record<string, number>
): Record<string, number> {
  const next = { ...fallback };
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const playerId of players) {
      const entry = record[playerId];
      if (typeof entry === "number") next[playerId] = entry;
    }
  }
  return next;
}

function normalizeReady(
  value: unknown,
  players: string[],
  fallback: Record<string, boolean>
): Record<string, boolean> {
  const next = { ...fallback };
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const playerId of players) {
      const entry = record[playerId];
      if (typeof entry === "boolean") next[playerId] = entry;
    }
  }
  return next;
}

function getRulesState(obj: unknown, players: string[]): GolfRulesState {
  const base: GolfRulesState = {
    players,
    hasDealt: false,
    dealNumber: 0,
    dealerIndex: 0,
    phase: "deal",
    firstPlayer: null,
    turnPhase: "turn",
    drawnFrom: null,
    knockedBy: null,
    finalTurnsRemaining: 0,
    peekReady: emptyReady(players),
    scores: Object.fromEntries(players.map((p) => [p, 0])),
    lastHandScores: Object.fromEntries(players.map((p) => [p, 0])),
  };

  if (!obj || typeof obj !== "object") return base;
  const o = obj as Record<string, unknown>;

  const playersFromState = Array.isArray(o.players)
    ? (o.players.filter((p) => typeof p === "string") as string[])
    : base.players;

  const resolvedPlayers =
    playersFromState.length > 0 ? playersFromState : players;

  return {
    players: resolvedPlayers,
    hasDealt: typeof o.hasDealt === "boolean" ? o.hasDealt : base.hasDealt,
    dealNumber:
      typeof o.dealNumber === "number" ? o.dealNumber : base.dealNumber,
    dealerIndex:
      typeof o.dealerIndex === "number" ? o.dealerIndex : base.dealerIndex,
    phase:
      o.phase === "deal" || o.phase === "peek" || o.phase === "play"
        ? (o.phase as RoundPhase)
        : base.phase,
    firstPlayer:
      typeof o.firstPlayer === "string" ? o.firstPlayer : base.firstPlayer,
    turnPhase:
      o.turnPhase === "turn" || o.turnPhase === "drawn"
        ? (o.turnPhase as TurnPhase)
        : base.turnPhase,
    drawnFrom:
      o.drawnFrom === "stock" || o.drawnFrom === "discard"
        ? (o.drawnFrom as DrawSource)
        : null,
    knockedBy: typeof o.knockedBy === "string" ? o.knockedBy : null,
    finalTurnsRemaining:
      typeof o.finalTurnsRemaining === "number"
        ? o.finalTurnsRemaining
        : base.finalTurnsRemaining,
    peekReady: normalizeReady(o.peekReady, resolvedPlayers, base.peekReady),
    scores: normalizeScores(o.scores, resolvedPlayers, base.scores),
    lastHandScores: normalizeScores(
      o.lastHandScores,
      resolvedPlayers,
      base.lastHandScores
    ),
  };
}

function layoutPileIds(playerId: string): string[] {
  return [
    `${playerId}-near-left`,
    `${playerId}-near-right`,
    `${playerId}-far-left`,
    `${playerId}-far-right`,
  ];
}

function drawPileId(playerId: string): string {
  return `${playerId}-draw`;
}

function getNextPlayer(current: string, players: string[]): string {
  const index = players.indexOf(current);
  if (index === -1) return players[0];
  return players[(index + 1) % players.length];
}

function rotatePlayers(players: string[], startIndex: number): string[] {
  if (players.length === 0) return [];
  const idx = ((startIndex % players.length) + players.length) % players.length;
  return [...players.slice(idx), ...players.slice(0, idx)];
}

function buildScoreboards(rulesState: GolfRulesState): Scoreboard[] {
  const dealLabel = Math.max(rulesState.dealNumber, 0);
  return [
    {
      id: "golf-score",
      title: phrase("Score (deal {deal} of {total})", {
        deal: dealLabel,
        total: MAX_DEALS,
      }),
      rows: 3,
      cols: 3,
      cells: [
        { row: 0, col: 0, text: phrase("Player"), role: "header" },
        { row: 0, col: 1, text: phrase("Total"), role: "header" },
        { row: 0, col: 2, text: phrase("Last hand"), role: "header" },
        { row: 1, col: 0, text: seatText("P1"), role: "body" },
        {
          row: 1,
          col: 1,
          text: String(rulesState.scores["P1"] ?? 0),
          role: "body",
        },
        {
          row: 1,
          col: 2,
          text: String(rulesState.lastHandScores["P1"] ?? 0),
          role: "body",
        },
        { row: 2, col: 0, text: seatText("P2"), role: "body" },
        {
          row: 2,
          col: 1,
          text: String(rulesState.scores["P2"] ?? 0),
          role: "body",
        },
        {
          row: 2,
          col: 2,
          text: String(rulesState.lastHandScores["P2"] ?? 0),
          role: "body",
        },
      ],
    },
  ];
}

function deriveActions(
  state: ValidationState,
  rulesState: GolfRulesState,
  currentPlayerId: string | null
) {
  if (!rulesState.hasDealt) return { rows: 0, cols: 0, cells: [] };
  if (state.winner) return { rows: 0, cols: 0, cells: [] };

  if (rulesState.phase === "peek") return readyGrid();

  if (rulesState.phase !== "play") return { rows: 0, cols: 0, cells: [] };
  if (!currentPlayerId) return { rows: 0, cols: 0, cells: [] };
  if (rulesState.turnPhase !== "turn") return { rows: 0, cols: 0, cells: [] };

  const cells = [
    {
      id: "knock",
      label: phrase("Knock"),
      row: 0,
      col: 0,
      enabled: rulesState.knockedBy === null,
    },
  ];

  return {
    rows: 1,
    cols: 1,
    cells,
  };
}

function getTopDeckCardId(state: ValidationState): number | null {
  const deck = state.piles["deck"];
  if (deck?.cards && deck.cards.length > 0) {
    return deck.cards[deck.cards.length - 1].id;
  }
  return deck?.topCard?.id ?? null;
}

function getTopDiscardCardId(state: ValidationState): number | null {
  const discard = state.piles["discard"];
  if (discard?.cards && discard.cards.length > 0) {
    return discard.cards[discard.cards.length - 1].id;
  }
  return discard?.topCard?.id ?? null;
}

function scoreLayout(
  projected: Record<
    string,
    { cardIds?: number[]; cards?: { id: number; rank: string; suit: string }[] }
  >,
  state: ValidationState,
  playerId: string
): number {
  let score = 0;
  for (const pileId of layoutPileIds(playerId)) {
    const pile = projected[pileId];
    const cardId = pile?.cardIds?.[0];
    if (!cardId) continue;
    const card =
      pile?.cards?.find((c) => c.id === cardId) ?? state.allCards[cardId];
    if (!card) continue;
    score += CARD_VALUES[card.rank] ?? 0;
  }
  return score;
}

export const golfRules: GameRuleModule = {
  evaluateForSeat(state, seat) {
    const { scores } = getRulesState(
      state.rulesState,
      state.players.map((player) => player.id)
    );
    // Lowest total wins: the match so far plus the layout as the deal's end
    // would score it. The state is a sampled world, so face-down cards the
    // seat has not seen are already drawn at random and need no averaging.
    const total = (pid: string) => {
      let sum = scores[pid] ?? 0;
      for (const pileId of layoutPileIds(pid)) {
        const card = cardsOf(state, pileId)[0];
        if (card) sum += CARD_VALUES[card.rank] ?? 0;
      }
      return sum;
    };
    const others = state.players
      .map((player) => player.id)
      .filter((pid) => pid !== seat);
    const best = Math.min(...others.map(total));
    return standingFromLead(best - total(seat), 10);
  },

  deriveTurnPromptForView(gameState) {
    const seatIds = gameState.players.map((player) => player.id);
    const rulesState = getRulesState(gameState.rulesState, seatIds);
    if (rulesState.phase === "peek") {
      return phrase("remember your two face-up cards, then press Ready");
    }
    if (rulesState.phase !== "play") return null;
    const last = !!rulesState.knockedBy;
    if (rulesState.turnPhase === "drawn") {
      if (rulesState.drawnFrom === "discard") {
        return last
          ? phrase("last turn: swap it into your four cards")
          : phrase("swap it into your four cards");
      }
      return last
        ? phrase("last turn: swap it into your four cards, or discard it")
        : phrase("swap it into your four cards, or discard it");
    }
    // Short enough to sit in two lines beside the Knock button.
    return last
      ? phrase("last turn: take a card from the stock or discard pile")
      : phrase("take a card from the stock or discard pile, or knock");
  },

  deriveSeatStatusForView(gameState) {
    const seatIds = gameState.players.map((player) => player.id);
    const { scores } = getRulesState(gameState.rulesState, seatIds);
    return seatNotes(seatIds, (seatId) => points(scores[seatId] ?? 0));
  },

  listLegalIntentsForPlayer(
    state: ValidationState,
    playerId: string
  ): ClientIntent[] {
    const intents: ClientIntent[] = [];
    const players = getPlayers(state);
    const rulesState = getRulesState(state.rulesState, players);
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

    if (rulesState.phase === "peek") {
      const readyIntent: ClientIntent = {
        type: "action",
        gameId,
        playerId,
        action: "ready",
      };
      if (this.validate(state, readyIntent).valid) intents.push(readyIntent);
      return intents;
    }

    if (rulesState.phase !== "play") return intents;

    if (!state.currentPlayer || state.currentPlayer !== playerId)
      return intents;

    if (rulesState.turnPhase === "turn") {
      const topDeckId = getTopDeckCardId(state);
      if (topDeckId) {
        intents.push({
          type: "move",
          gameId,
          playerId,
          fromPileId: "deck",
          toPileId: drawPileId(playerId),
          cardId: topDeckId,
        });
      }
      const topDiscardId = getTopDiscardCardId(state);
      if (topDiscardId) {
        intents.push({
          type: "move",
          gameId,
          playerId,
          fromPileId: "discard",
          toPileId: drawPileId(playerId),
          cardId: topDiscardId,
        });
      }
      if (rulesState.knockedBy === null) {
        intents.push({ type: "action", gameId, playerId, action: "knock" });
      }
      return intents.filter((intent) => this.validate(state, intent).valid);
    }

    const drawPile = state.piles[drawPileId(playerId)];
    const drawnCardId = drawPile?.cards?.[0]?.id;
    if (!drawnCardId) return intents;

    for (const pileId of layoutPileIds(playerId)) {
      const candidate: ClientIntent = {
        type: "move",
        gameId,
        playerId,
        fromPileId: drawPileId(playerId),
        toPileId: pileId,
        cardId: drawnCardId,
      };
      if (this.validate(state, candidate).valid) intents.push(candidate);
    }

    const discardCandidate: ClientIntent = {
      type: "move",
      gameId,
      playerId,
      fromPileId: drawPileId(playerId),
      toPileId: "discard",
      cardId: drawnCardId,
    };
    if (this.validate(state, discardCandidate).valid) {
      intents.push(discardCandidate);
    }

    return intents;
  },

  deriveDisplay(state: ValidationState) {
    const players = getPlayers(state);
    const rulesState = { ...getRulesState(state.rulesState, players), players };
    return {
      actions: deriveActions(state, rulesState, state.currentPlayer),
      scoreboards: buildScoreboards(rulesState),
    };
  },

  validate(state: ValidationState, intent: ClientIntent): ValidationResult {
    const players = getPlayers(state);
    const rulesState = getRulesState(state.rulesState, players);
    const engineEvents: EngineEvent[] = [];
    let nextRulesState: GolfRulesState = { ...rulesState, players };

    if (state.winner) {
      return {
        valid: false,
        reason: phrase("The game is over."),
        engineEvents: [],
      };
    }

    if (!rulesState.hasDealt) {
      if (intent.type !== "action" || intent.action !== "start-game") {
        return {
          valid: false,
          reason: phrase("The game hasn't started yet."),
          engineEvents: [],
        };
      }

      if (rulesState.dealNumber >= MAX_DEALS) {
        return {
          valid: false,
          reason: phrase("All nine deals have been played."),
          engineEvents: [],
        };
      }

      const totalCards = Object.keys(state.allCards).length;
      if (totalCards !== 52) {
        return {
          valid: false,
          reason: "Golf uses a standard 52-card deck.",
          engineEvents: [],
        };
      }

      const nextDealNumber = rulesState.dealNumber + 1;
      const dealerIndex = rulesState.dealerIndex % Math.max(players.length, 1);
      const dealerId = players[dealerIndex] ?? players[0];
      const firstPlayer = getNextPlayer(dealerId, players);
      const nextDealerIndex = (dealerIndex + 1) % players.length;

      engineEvents.push(
        ...gatherAllCards(state, { previousEvents: engineEvents })
      );

      const projected = projectPilesAfterEvents(state, engineEvents);
      const deckCardIds = projected["deck"]?.cardIds ?? [];
      if (deckCardIds.length < players.length * 4 + 1) {
        return {
          valid: false,
          reason: "Not enough cards to deal.",
          engineEvents: [],
        };
      }

      const deckSet = new Set(deckCardIds);
      const shuffled = shuffleAllCards(state, nextDealNumber, "GOLF", {
        useCurrentDeckIfFull: false,
      });

      const popNext = () => {
        for (let i = shuffled.length - 1; i >= 0; i--) {
          const cardId = shuffled[i];
          if (deckSet.has(cardId)) {
            deckSet.delete(cardId);
            return cardId;
          }
        }
        return null;
      };

      const dealOrder = rotatePlayers(players, dealerIndex + 1);
      for (const position of DEAL_POSITIONS) {
        for (const playerId of dealOrder) {
          const cardId = popNext();
          if (!cardId) {
            return {
              valid: false,
              reason: "Unexpected empty deck during deal.",
              engineEvents: [],
            };
          }
          engineEvents.push({
            type: "move-cards",
            fromPileId: "deck",
            toPileId: `${playerId}-${position}`,
            cardIds: [cardId],
          });
        }
      }

      const discardId = popNext();
      if (!discardId) {
        return {
          valid: false,
          reason: "No card available for the initial discard.",
          engineEvents: [],
        };
      }
      engineEvents.push({
        type: "move-cards",
        fromPileId: "deck",
        toPileId: "discard",
        cardIds: [discardId],
      });

      for (const playerId of players) {
        engineEvents.push(
          {
            type: "set-pile-visibility",
            pileId: `${playerId}-near-left`,
            visibility: "owner",
          },
          {
            type: "set-pile-visibility",
            pileId: `${playerId}-near-right`,
            visibility: "owner",
          },
          {
            type: "set-pile-visibility",
            pileId: `${playerId}-far-left`,
            visibility: "hidden",
          },
          {
            type: "set-pile-visibility",
            pileId: `${playerId}-far-right`,
            visibility: "hidden",
          }
        );
      }

      nextRulesState = {
        ...nextRulesState,
        hasDealt: true,
        dealNumber: nextDealNumber,
        dealerIndex: nextDealerIndex,
        phase: "peek",
        firstPlayer,
        turnPhase: "turn",
        drawnFrom: null,
        knockedBy: null,
        finalTurnsRemaining: 0,
        peekReady: emptyReady(players),
      };

      engineEvents.push({ type: "set-current-player", player: firstPlayer });
      engineEvents.push({
        type: "set-rules-state",
        rulesState: nextRulesState,
      });

      return { valid: true, engineEvents };
    }

    if (rulesState.phase === "peek") {
      if (intent.type !== "action" || intent.action !== "ready") {
        return {
          valid: false,
          reason: phrase("Look at your two nearest cards, then press Ready."),
          engineEvents: [],
        };
      }

      const press = pressReady({
        order: players,
        ready: rulesState.peekReady,
        seat: intent.playerId,
        turn: state.currentPlayer,
        strictTurn: false,
        notYourTurn: phrase("Wait for your turn to press Ready."),
        alreadyReady: phrase("You've already pressed Ready."),
      });
      if (!press.ok) {
        return { valid: false, reason: press.reason, engineEvents: [] };
      }
      const nextReady = press.ready;

      engineEvents.push(
        {
          type: "set-pile-visibility",
          pileId: `${intent.playerId}-near-left`,
          visibility: "hidden",
        },
        {
          type: "set-pile-visibility",
          pileId: `${intent.playerId}-near-right`,
          visibility: "hidden",
        }
      );

      nextRulesState = {
        ...nextRulesState,
        peekReady: nextReady,
      };

      let nextCurrentPlayer: string | null = null;
      if (press.waitingFor === null) {
        nextCurrentPlayer = nextRulesState.firstPlayer ?? players[0] ?? null;
        nextRulesState = {
          ...nextRulesState,
          phase: "play",
          turnPhase: "turn",
          drawnFrom: null,
          knockedBy: null,
          finalTurnsRemaining: 0,
        };
        engineEvents.push({
          type: "set-current-player",
          player: nextCurrentPlayer,
        });
      } else {
        nextCurrentPlayer = press.waitingFor;
        engineEvents.push({
          type: "set-current-player",
          player: nextCurrentPlayer,
        });
      }

      engineEvents.push({
        type: "set-rules-state",
        rulesState: nextRulesState,
      });

      return { valid: true, engineEvents };
    }

    if (rulesState.phase !== "play") {
      return {
        valid: false,
        reason: phrase("The hand hasn't started yet."),
        engineEvents: [],
      };
    }

    if (!state.currentPlayer || state.currentPlayer !== intent.playerId) {
      return {
        valid: false,
        reason: phrase("It's not your turn yet."),
        engineEvents: [],
      };
    }

    const currentPlayer = state.currentPlayer;

    if (intent.type === "action") {
      if (rulesState.turnPhase !== "turn") {
        return {
          valid: false,
          reason: phrase("First use the card you took."),
          engineEvents: [],
        };
      }

      if (intent.action === "knock") {
        if (rulesState.knockedBy !== null) {
          return {
            valid: false,
            reason: phrase("Someone has already knocked."),
            engineEvents: [],
          };
        }
        const nextPlayer = getNextPlayer(currentPlayer, players);
        nextRulesState = {
          ...nextRulesState,
          knockedBy: currentPlayer,
          finalTurnsRemaining: players.length - 1,
          turnPhase: "turn",
          drawnFrom: null,
        };
        engineEvents.push({ type: "set-current-player", player: nextPlayer });
      } else {
        return {
          valid: false,
          reason: phrase("That isn't possible right now."),
          engineEvents: [],
        };
      }

      engineEvents.push({
        type: "set-rules-state",
        rulesState: nextRulesState,
      });

      return { valid: true, engineEvents };
    }

    if (intent.type !== "move") {
      return {
        valid: false,
        reason: phrase("That isn't possible right now."),
        engineEvents: [],
      };
    }

    const drawPile = drawPileId(currentPlayer);
    if (rulesState.turnPhase === "turn") {
      const drawPileSize = state.piles[drawPile]?.size ?? 0;
      if (drawPileSize > 0) {
        return {
          valid: false,
          reason: phrase("You've already taken a card this turn."),
          engineEvents: [],
        };
      }

      if (intent.fromPileId === "deck" && intent.toPileId === drawPile) {
        const movedCardIds =
          intent.cardId !== undefined
            ? [intent.cardId]
            : (intent.cardIds ?? []);
        if (movedCardIds.length !== 1) {
          return {
            valid: false,
            reason: phrase("Take one card at a time."),
            engineEvents: [],
          };
        }

        const topDeckId = getTopDeckCardId(state);
        if (!topDeckId) {
          return {
            valid: false,
            reason: phrase("The stock is empty."),
            engineEvents: [],
          };
        }

        if (movedCardIds[0] !== topDeckId) {
          return {
            valid: false,
            reason: phrase("Take the top card of the stock."),
            engineEvents: [],
          };
        }

        engineEvents.push({
          type: "move-cards",
          fromPileId: "deck",
          toPileId: drawPile,
          cardIds: movedCardIds as [number],
        });
        nextRulesState = {
          ...nextRulesState,
          turnPhase: "drawn",
          drawnFrom: "stock",
        };

        engineEvents.push({
          type: "set-rules-state",
          rulesState: nextRulesState,
        });

        return { valid: true, engineEvents };
      }

      if (intent.fromPileId === "discard" && intent.toPileId === drawPile) {
        const movedCardIds =
          intent.cardId !== undefined
            ? [intent.cardId]
            : (intent.cardIds ?? []);
        if (movedCardIds.length !== 1) {
          return {
            valid: false,
            reason: phrase("Take one card at a time."),
            engineEvents: [],
          };
        }

        const topDiscardId = getTopDiscardCardId(state);
        if (!topDiscardId || movedCardIds[0] !== topDiscardId) {
          return {
            valid: false,
            reason: phrase("Take the top card of the discard pile."),
            engineEvents: [],
          };
        }

        engineEvents.push({
          type: "move-cards",
          fromPileId: "discard",
          toPileId: drawPile,
          cardIds: movedCardIds as [number],
        });
        nextRulesState = {
          ...nextRulesState,
          turnPhase: "drawn",
          drawnFrom: "discard",
        };

        engineEvents.push({
          type: "set-rules-state",
          rulesState: nextRulesState,
        });

        return { valid: true, engineEvents };
      }

      return {
        valid: false,
        reason: phrase("Take the top card of the stock or the discard pile."),
        engineEvents: [],
      };
    }

    if (rulesState.turnPhase !== "drawn") {
      return {
        valid: false,
        reason: phrase("First take a card from the stock or the discard pile."),
        engineEvents: [],
      };
    }

    if (intent.fromPileId !== drawPile) {
      return {
        valid: false,
        reason: phrase("Use the card you took."),
        engineEvents: [],
      };
    }

    const movedCardIds =
      intent.cardId !== undefined ? [intent.cardId] : (intent.cardIds ?? []);
    if (movedCardIds.length !== 1) {
      return {
        valid: false,
        reason: phrase("Move one card at a time."),
        engineEvents: [],
      };
    }

    const targetPile = intent.toPileId;
    const playerLayouts = new Set(layoutPileIds(currentPlayer));

    if (targetPile === "discard") {
      if (rulesState.drawnFrom !== "stock") {
        return {
          valid: false,
          reason: phrase(
            "A card taken from the discard pile must be swapped into your four cards."
          ),
          engineEvents: [],
        };
      }
      engineEvents.push({
        type: "move-cards",
        fromPileId: drawPile,
        toPileId: "discard",
        cardIds: movedCardIds as [number],
      });
    } else if (playerLayouts.has(targetPile)) {
      const replaced = state.piles[targetPile]?.cards?.[0];
      if (!replaced) {
        return {
          valid: false,
          reason: phrase("There's no card there to swap."),
          engineEvents: [],
        };
      }

      engineEvents.push({
        type: "move-cards",
        fromPileId: drawPile,
        toPileId: targetPile,
        cardIds: movedCardIds as [number],
      });
      engineEvents.push({
        type: "move-cards",
        fromPileId: targetPile,
        toPileId: "discard",
        cardIds: [replaced.id],
      });
    } else {
      return {
        valid: false,
        reason: phrase("Swap it with one of your own four cards."),
        engineEvents: [],
      };
    }

    const projectedAfterMove = projectPilesAfterEvents(state, engineEvents);
    let endHand = false;
    let nextPlayer: string | null = null;

    nextRulesState = {
      ...nextRulesState,
      turnPhase: "turn",
      drawnFrom: null,
    };

    if (rulesState.knockedBy) {
      const remaining = Math.max(0, rulesState.finalTurnsRemaining - 1);
      nextRulesState.finalTurnsRemaining = remaining;
      if (remaining <= 0) {
        endHand = true;
      } else {
        nextPlayer = getNextPlayer(currentPlayer, players);
      }
    } else if ((projectedAfterMove.deck?.size ?? 0) === 0) {
      // An empty stock ends the hand, so a hand nobody knocks in still ends.
      endHand = true;
    } else {
      nextPlayer = getNextPlayer(currentPlayer, players);
    }

    if (endHand) {
      const handScores: Record<string, number> = {};
      for (const playerId of players) {
        handScores[playerId] = scoreLayout(projectedAfterMove, state, playerId);
      }

      const updatedScores: Record<string, number> = {
        ...nextRulesState.scores,
      };
      for (const playerId of players) {
        updatedScores[playerId] =
          (updatedScores[playerId] ?? 0) + (handScores[playerId] ?? 0);
      }

      nextRulesState = {
        ...nextRulesState,
        hasDealt: false,
        phase: "deal",
        firstPlayer: null,
        scores: updatedScores,
        lastHandScores: handScores,
        knockedBy: null,
        finalTurnsRemaining: 0,
        peekReady: emptyReady(players),
      };

      for (const playerId of players) {
        for (const pileId of layoutPileIds(playerId)) {
          engineEvents.push({
            type: "set-pile-visibility",
            pileId,
            visibility: "public",
          });
        }
      }

      engineEvents.push({ type: "set-current-player", player: null });

      if (nextRulesState.dealNumber >= MAX_DEALS) {
        const p1Score = updatedScores[players[0]] ?? 0;
        const p2Score = updatedScores[players[1]] ?? 0;
        let winner: string | null = null;
        if (p1Score < p2Score) winner = players[0];
        if (p2Score < p1Score) winner = players[1];
        engineEvents.push({ type: "set-winner", winner });
      }
    } else if (nextPlayer) {
      engineEvents.push({ type: "set-current-player", player: nextPlayer });
    }

    engineEvents.push({
      type: "set-rules-state",
      rulesState: nextRulesState,
    });

    return { valid: true, engineEvents };
  },
};

export const golfPlugin: GamePlugin = {
  id: "golf",
  ruleModule: golfRules,
  validationHints: {
    sharedPileIds: [
      "deck",
      "P1-near-left",
      "P1-near-right",
      "P1-far-left",
      "P1-far-right",
      "P2-near-left",
      "P2-near-right",
      "P2-far-left",
      "P2-far-right",
      "P1-draw",
      "P2-draw",
    ],
  },
};

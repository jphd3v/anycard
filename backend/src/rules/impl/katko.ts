import { collectTrick, plainTrickWinner } from "../util/tricks.js";
import type { GameRuleModule, GamePlugin } from "../interface.js";
import type { ValidationState } from "../../validation-state.js";
import type {
  ClientIntent,
  GameLogEntry,
  GameState,
  Scoreboard,
} from "../../../../shared/schemas.js";
import type {
  ValidationResult,
  EngineEvent,
} from "../../../../shared/validation.js";
import { getSuitSymbol } from "../../util/card-notation.js";
import { gatherAllCards, shuffleAllCards } from "../util/dealing.js";
import { points, seatNotes } from "../util/seat-status.js";
import { cardsOf, standingFromLead } from "../util/standing.js";
import {
  isPhrase,
  phrase,
  seatRef,
  seatText,
  type Text,
} from "../../../../shared/phrase.js";

interface KatkoRulesState {
  hasDealt: boolean;
  dealNumber: number; // NEW: tracks rounds for deterministic seed
  phase: "deal" | "play" | "game-over";
  scores: Record<string, number>;
  dealer: string;
  leadSuit: string | null;
  trickCount: number; // 0 to 5
  result: Text | null;
  recap: Text[]; // game history summaries, for the log and the AI
}

/**
 * Format a trick summary for the recap.
 * Example: "Trick 3: P1 K♠️, P2 7♠️. P1 wins."
 */
function formatTrickSummary(
  trickNumber: number,
  leadCard: { rank: string; suit: string; playedBy: string },
  followCard: { rank: string; suit: string; playedBy: string },
  winner: string
): Text {
  return phrase(
    "Trick {n}: {leader} {leadCard}, {follower} {followCard}. {winner} wins.",
    {
      n: trickNumber,
      leader: leadCard.playedBy,
      leadCard: `${leadCard.rank}${getSuitSymbol(leadCard.suit)}`,
      follower: followCard.playedBy,
      followCard: `${followCard.rank}${getSuitSymbol(followCard.suit)}`,
      winner,
    }
  );
}

/**
 * Create a hand summary that collapses trick-by-trick details.
 * Example: "Hand 2: P1 won the last trick. Score: P1 1, P2 1."
 */
function formatHandSummary(
  handNumber: number,
  winner: string,
  scores: Record<string, number>
): Text {
  return phrase(
    "Hand {n}: {winner} won the last trick. Score: P1 {p1}, P2 {p2}.",
    {
      n: handNumber,
      winner,
      p1: scores["P1"] || 0,
      p2: scores["P2"] || 0,
    }
  );
}

function getRulesState(obj: unknown): KatkoRulesState {
  const base: KatkoRulesState = {
    hasDealt: false,
    dealNumber: 0,
    phase: "deal",
    scores: { P1: 0, P2: 0 },
    dealer: "P1",
    leadSuit: null,
    trickCount: 0,
    result: null,
    recap: [],
  };
  if (!obj || typeof obj !== "object") return base;
  const o = obj as Record<string, unknown>;
  return {
    hasDealt: typeof o.hasDealt === "boolean" ? o.hasDealt : base.hasDealt,
    dealNumber:
      typeof o.dealNumber === "number" ? o.dealNumber : base.dealNumber,
    phase: ["deal", "play", "game-over"].includes(o.phase as string)
      ? (o.phase as KatkoRulesState["phase"])
      : base.phase,
    scores:
      o.scores && typeof o.scores === "object"
        ? (o.scores as Record<string, number>)
        : base.scores,
    dealer: typeof o.dealer === "string" ? o.dealer : base.dealer,
    leadSuit: typeof o.leadSuit === "string" ? o.leadSuit : base.leadSuit,
    trickCount:
      typeof o.trickCount === "number" ? o.trickCount : base.trickCount,
    result:
      typeof o.result === "string" || isPhrase(o.result)
        ? o.result
        : base.result,
    recap: Array.isArray(o.recap) ? o.recap : base.recap,
  };
}

const RANK_MAP: Record<string, number> = {
  "2": 2,
  "3": 3,
  "4": 4,
  "5": 5,
  "6": 6,
  "7": 7,
  "8": 8,
  "9": 9,
  "10": 10,
  J: 11,
  Q: 12,
  K: 13,
  A: 14,
};

function getRankValue(rankStr: string): number {
  return RANK_MAP[rankStr] || 0;
}

function getOtherPlayer(current: string): string {
  return current === "P1" ? "P2" : "P1";
}

/**
 * The chance `seat` takes the last trick of the hand in play, guessed from
 * the cards it still has to play against its opponent's. With one card each
 * it is exact: the leader wins unless the follower beats it in suit.
 */
function lastTrickChance(state: GameState, seat: string): number {
  const other = getOtherPlayer(seat);
  const trick = cardsOf(state, "trick");
  // A card in the trick is the leader's; the follower is to play.
  const leader =
    trick.length > 0 ? getOtherPlayer(state.currentPlayer ?? seat) : null;
  const cardsLeft = (pid: string) => [
    ...cardsOf(state, `${pid}-hand`),
    ...(pid === leader ? trick : []),
  ];
  const mine = cardsLeft(seat);
  const theirs = cardsLeft(other);
  if (mine.length === 0 || theirs.length === 0) return 0.5;
  if (mine.length === 1 && theirs.length === 1) {
    const lead = (leader ?? state.currentPlayer) === seat;
    const [led, follow] = lead ? [mine[0], theirs[0]] : [theirs[0], mine[0]];
    const followerWins =
      follow.suit === led.suit &&
      getRankValue(follow.rank) > getRankValue(led.rank);
    return lead === followerWins ? 0 : 1;
  }
  const mean = (cards: { rank: string }[]) =>
    cards.reduce((sum, card) => sum + getRankValue(card.rank), 0) /
    cards.length;
  return 0.5 + 0.5 * Math.tanh((mean(mine) - mean(theirs)) / 4);
}

function buildScoreboard(rulesState: KatkoRulesState): Scoreboard[] {
  return [
    {
      id: "katko-score",
      title: phrase("Score"),
      rows: 2,
      cols: 2,
      cells: [
        { row: 0, col: 0, text: seatText("P1"), role: "header" },
        {
          row: 0,
          col: 1,
          text: String(rulesState.scores["P1"] || 0),
          role: "body",
        },
        { row: 1, col: 0, text: seatText("P2"), role: "header" },
        {
          row: 1,
          col: 1,
          text: String(rulesState.scores["P2"] || 0),
          role: "body",
        },
      ],
    },
  ];
}

/**
 * The hand's result and summary are kept with the seats spelled into their
 * keys ("Score: P1 {p1}, P2 {p2}"), which saved games fix. The log shows
 * them through keys that name each seat.
 */
function namingSeats(text: Text): Text {
  if (!isPhrase(text)) return text;
  const params = {
    ...text.params,
    first: seatRef("P1"),
    second: seatRef("P2"),
  };
  switch (text.key) {
    case "Hand {n}: {player} took the last trick and wins the point. Score: P1 {p1}, P2 {p2}.":
      return phrase(
        "Hand {n}: {player} took the last trick and wins the point. Score: {first} {p1}, {second} {p2}.",
        params
      );
    case "Hand {n}: {winner} won the last trick. Score: P1 {p1}, P2 {p2}.":
      return phrase(
        "Hand {n}: {winner} won the last trick. Score: {first} {p1}, {second} {p2}.",
        params
      );
    default:
      return text;
  }
}

export const katkoRules: GameRuleModule = {
  evaluateForSeat(state, seat) {
    const rulesState = getRulesState(state.rulesState);
    // Match points, plus this hand's point as the chance of taking the
    // last trick, the only one that scores.
    const inHand = rulesState.phase === "play" && rulesState.hasDealt;
    const chance = inHand ? lastTrickChance(state, seat) : 0.5;
    const lead =
      (rulesState.scores[seat] ?? 0) -
      (rulesState.scores[getOtherPlayer(seat)] ?? 0) +
      (2 * chance - 1);
    return standingFromLead(lead, 1);
  },

  formatGameLog(_initialState, _events, genericEntries): GameLogEntry[] {
    return genericEntries.map((entry) => ({
      ...entry,
      message: namingSeats(entry.message),
    }));
  },

  deriveSeatStatusForView(gameState) {
    const { scores } = getRulesState(gameState.rulesState);
    return seatNotes(
      gameState.players.map((player) => player.id),
      (seatId) => points(scores[seatId] ?? 0)
    );
  },

  deriveDisplay(state: ValidationState) {
    return {
      actions: { rows: 0, cols: 0, cells: [] },
      scoreboards: buildScoreboard(getRulesState(state.rulesState)),
    };
  },

  validate(state: ValidationState, intent: ClientIntent): ValidationResult {
    const engineEvents: EngineEvent[] = [];
    const rulesState = getRulesState(state.rulesState);

    // 0. Handle Start Game / New Round Deal
    if (!rulesState.hasDealt) {
      if (intent.type === "action" && intent.action === "start-game") {
        const deckPile = state.piles["deck"];
        if (!deckPile || !deckPile.cards) {
          return {
            valid: false,
            reason: "System Error: Deck not found",
            engineEvents: [],
          };
        }

        const nextDealNumber = (rulesState.dealNumber || 0) + 1;
        const currentDeckCards = deckPile.cards;
        let cardsToDeal: number[] = [];

        if (nextDealNumber === 1 || currentDeckCards.length < 10) {
          // Time to shuffle (first deal or deck empty)
          engineEvents.push(...gatherAllCards(state));

          // Use a specific shuffle seed based on how many times we've shuffled
          const shuffleCount = Math.floor((nextDealNumber - 1) / 5); // Approx 5 deals per deck
          const shuffledCardIds = shuffleAllCards(state, shuffleCount, "KATKO");
          cardsToDeal = shuffledCardIds;
        } else {
          // Deal from remaining cards
          cardsToDeal = currentDeckCards.map((c) => c.id);
        }

        if (cardsToDeal.length < 10) {
          return { valid: false, reason: "Deck exhausted.", engineEvents: [] };
        }

        const p1Cards = cardsToDeal.slice(0, 5);
        const p2Cards = cardsToDeal.slice(5, 10);

        engineEvents.push(
          {
            type: "move-cards",
            fromPileId: "deck",
            toPileId: "P1-hand",
            cardIds: p1Cards as [number, ...number[]],
          },
          {
            type: "move-cards",
            fromPileId: "deck",
            toPileId: "P2-hand",
            cardIds: p2Cards as [number, ...number[]],
          }
        );

        const starter = getOtherPlayer(rulesState.dealer);

        // Add hand start message to recap
        const nextRecap = [
          ...rulesState.recap,
          phrase("Hand {n} started, dealer {dealer}.", {
            n: nextDealNumber,
            dealer: rulesState.dealer,
          }),
        ];

        engineEvents.push({
          type: "set-rules-state",
          rulesState: {
            ...rulesState,
            hasDealt: true,
            dealNumber: nextDealNumber,
            phase: "play",
            leadSuit: null,
            trickCount: 0,
            result: null,
            recap: nextRecap,
          },
        });

        engineEvents.push({ type: "set-current-player", player: starter });

        return { valid: true, engineEvents };
      } else {
        return {
          valid: false,
          reason: phrase("The cards haven't been dealt yet."),
          engineEvents: [],
        };
      }
    }

    if (state.winner)
      return {
        valid: false,
        reason: phrase("The game is over."),
        engineEvents: [],
      };

    // 1. Move Validation
    if (intent.type !== "move")
      return {
        valid: false,
        reason: phrase("Play a card from your hand."),
        engineEvents: [],
      };

    if (state.currentPlayer !== intent.playerId)
      return {
        valid: false,
        reason: phrase("It's not your turn yet."),
        engineEvents: [],
      };

    const handId = `${intent.playerId}-hand`;
    if (intent.fromPileId !== handId)
      return {
        valid: false,
        reason: phrase("Play a card from your own hand."),
        engineEvents: [],
      };
    if (intent.toPileId !== "trick")
      return {
        valid: false,
        reason: phrase("Play your card to the trick."),
        engineEvents: [],
      };

    const hand = state.piles[handId];
    // Engine guarantees card exists in source pile
    const playedCard = hand.cards!.find((c) => c.id === intent.cardId)!;

    // Check Suit
    const trick = state.piles["trick"];
    const trickCards = trick?.cards || [];

    if (trickCards.length > 0) {
      // Following
      const leadCard = trickCards[0];
      const leadSuit = leadCard.suit;

      if (playedCard.suit !== leadSuit) {
        // Check if player has lead suit
        const hasSuitInHand = hand.cards?.some((c) => c.suit === leadSuit);
        if (hasSuitInHand) {
          return {
            valid: false,
            reason: phrase(
              "Follow suit: you have {suit}, so play one of them.",
              {
                suit: getSuitSymbol(leadSuit),
              }
            ),
            engineEvents: [],
          };
        }
      }
    }

    // Valid move
    engineEvents.push({
      type: "move-cards",
      fromPileId: handId,
      toPileId: "trick",
      cardIds: [playedCard.id],
    });

    // Logic after move
    const cardsInTrick = trickCards.length + 1; // +1 for the card just played

    let nextPlayer = getOtherPlayer(intent.playerId);
    const nextRulesState = { ...rulesState };

    if (cardsInTrick === 1) {
      // First card played
      nextRulesState.leadSuit = playedCard.suit;
      engineEvents.push({ type: "set-current-player", player: nextPlayer });
    } else {
      // Trick complete (2 cards)
      const c1 = trickCards[0]; // Lead
      const c2 = playedCard; // Follow

      // Determine who played the lead card
      const leadPlayer = getOtherPlayer(intent.playerId);

      // The follower wins only with a higher card of the suit led.
      const winnerId =
        plainTrickWinner(
          [
            { player: leadPlayer, rank: c1.rank, suit: c1.suit, cardId: c1.id },
            {
              player: intent.playerId,
              rank: c2.rank,
              suit: c2.suit,
              cardId: c2.id,
            },
          ],
          getRankValue,
          null
        )?.player ?? leadPlayer;

      // Winner leads next
      nextPlayer = winnerId;
      engineEvents.push({ type: "set-current-player", player: winnerId });

      // Announce trick winner
      engineEvents.push({
        type: "announce",
        text: phrase("{player} takes the trick.", {
          player: seatRef(winnerId),
        }),
        anchor: { type: "pile", pileId: "trick" },
      });

      // Move trick to discard
      engineEvents.push(
        ...collectTrick({
          state,
          toPileId: "discard",
          cardIds: [c1.id, c2.id],
          captioned: false,
          trickPileId: "trick",
        })
      );

      nextRulesState.trickCount++;
      nextRulesState.leadSuit = null;

      // Add trick summary to recap
      const trickSummary = formatTrickSummary(
        nextRulesState.trickCount,
        { rank: c1.rank, suit: c1.suit, playedBy: leadPlayer },
        { rank: c2.rank, suit: c2.suit, playedBy: intent.playerId },
        winnerId
      );

      // Check if round over (5 tricks)
      if (nextRulesState.trickCount >= 5) {
        // Point to winner of LAST trick
        const currentScores = { ...nextRulesState.scores };
        currentScores[winnerId] = (currentScores[winnerId] || 0) + 1;
        nextRulesState.scores = currentScores;
        // The result and recap stay in rulesState for the game log, naming
        // seats by id so that saved games replay to the same state.
        nextRulesState.result = phrase(
          "Hand {n}: {player} took the last trick and wins the point. Score: P1 {p1}, P2 {p2}.",
          {
            n: rulesState.dealNumber,
            player: winnerId,
            p1: currentScores["P1"] || 0,
            p2: currentScores["P2"] || 0,
          }
        );

        // Collapse recap to hand summary (replace trick-by-trick with summary)
        nextRulesState.recap = [
          formatHandSummary(rulesState.dealNumber, winnerId, currentScores),
        ];

        // Check game win (first to 3)
        if (currentScores[winnerId] >= 3) {
          nextRulesState.phase = "game-over";
          engineEvents.push({ type: "set-winner", winner: winnerId });
        } else {
          // Prepare next round
          nextRulesState.hasDealt = false;
          nextRulesState.phase = "deal";
          nextRulesState.dealer = winnerId; // Winner of last trick becomes the next dealer
          nextRulesState.trickCount = 0;
        }
      } else {
        // Add trick summary to recap (not end of hand)
        nextRulesState.recap = [...rulesState.recap, trickSummary];
      }
    }

    engineEvents.push({ type: "set-rules-state", rulesState: nextRulesState });

    return { valid: true, engineEvents };
  },

  listLegalIntentsForPlayer(
    state: ValidationState,
    playerId: string
  ): ClientIntent[] {
    const intents: ClientIntent[] = [];
    const rulesState = getRulesState(state.rulesState);
    const gameId = state.gameId;

    if (!rulesState?.hasDealt) {
      const candidate: ClientIntent = {
        type: "action",
        gameId,
        playerId,
        action: "start-game",
      };
      if (this.validate(state, candidate).valid) {
        intents.push(candidate);
      }
      return intents;
    }

    if (state.winner || state.currentPlayer !== playerId) return [];

    const handId = `${playerId}-hand`;
    const hand = state.piles[handId];
    if (!hand || !hand.cards) return [];

    const candidates: ClientIntent[] = [];
    for (const card of hand.cards) {
      candidates.push({
        type: "move",
        gameId,
        playerId,
        fromPileId: handId,
        toPileId: "trick",
        cardId: card.id,
      });
    }

    for (const c of candidates) {
      if (this.validate(state, c).valid) {
        intents.push(c);
      }
    }

    return intents;
  },
};

export const katkoPlugin: GamePlugin = {
  id: "katko",
  ruleModule: katkoRules,
  validationHints: {
    sharedPileIds: ["deck", "trick", "discard", "P1-hand", "P2-hand"],
  },
};

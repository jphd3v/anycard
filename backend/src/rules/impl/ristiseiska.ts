import { GameRuleModule, GamePlugin, ValidationHints } from "../interface.js";
import { ValidationState } from "../../validation-state.js";
import {
  ActionGrid,
  ClientIntent,
  Scoreboard,
} from "../../../../shared/schemas.js";
import {
  ValidationResult,
  EngineEvent,
} from "../../../../shared/validation.js";
import { projectPilesAfterEvents, type ProjectedPiles } from "../util/piles.js";
import {
  gatherAllCards,
  shuffleAllCards,
  distributeRoundRobin,
} from "../util/dealing.js";
import { activeSeatOrder, nextInSeatOrder } from "../util/turn-order.js";
import { phrase, seatText } from "../../../../shared/phrase.js";
import { getSuitSymbol } from "../../util/card-notation.js";
import { isOver } from "../../../../shared/outcome.js";
import { cardsOf, standingFromLead } from "../util/standing.js";

// Physical clockwise seating from rules/ristiseiska/ristiseiska.layout-*.json:
// P2 top, P3 left, P1 right — clockwise from P1 is P1, P3, P2, not array order.
const CLOCKWISE_SEAT_ORDER = ["P1", "P3", "P2"] as const;

type Suit = "clubs" | "diamonds" | "hearts" | "spades";

type AceEnd = "low" | "high";

interface RistiseiskaRulesState {
  hasDealt: boolean;
  phase: "setup" | "playing" | "ended";
  starter: string | null;
  result: string | null;
  // Where each suit's Ace goes, chosen by whoever first finishes an end of
  // the suit with its 2 or King.
  aceEnds?: Partial<Record<Suit, AceEnd>>;
  // A player who has just finished the suit's first end, choosing its Ace's
  // end before the turn passes.
  aceChoice?: { suit: Suit; player: string };
}

const ACE_ACTIONS: Record<string, AceEnd> = {
  "ace-low": "low",
  "ace-high": "high",
};

const SUITS: Suit[] = ["clubs", "diamonds", "hearts", "spades"];
const RANK_ORDER: string[] = [
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "10",
  "J",
  "Q",
  "K",
  "A",
];

const PASS_ACTIONS: ActionGrid = {
  rows: 1,
  cols: 1,
  cells: [{ id: "pass", label: phrase("Pass"), enabled: true, row: 0, col: 0 }],
};

const EMPTY_ACTIONS: ActionGrid = { rows: 0, cols: 0, cells: [] };

const ACE_CHOICE_ACTIONS: ActionGrid = {
  rows: 1,
  cols: 2,
  cells: [
    {
      id: "ace-low",
      label: phrase("Ace after the 2"),
      enabled: true,
      row: 0,
      col: 0,
    },
    {
      id: "ace-high",
      label: phrase("Ace after the King"),
      enabled: true,
      row: 0,
      col: 1,
    },
  ],
};

function readRulesState(raw: unknown): RistiseiskaRulesState {
  const rulesState = (raw as Partial<RistiseiskaRulesState>) ?? {};
  return {
    hasDealt: rulesState.hasDealt ?? false,
    phase: rulesState.phase ?? "setup",
    starter: rulesState.starter ?? null,
    result: rulesState.result ?? null,
    ...(rulesState.aceEnds ? { aceEnds: { ...rulesState.aceEnds } } : {}),
    ...(rulesState.aceChoice ? { aceChoice: rulesState.aceChoice } : {}),
  };
}

function getSuitPileId(suit: string): string {
  return `${suit}-table`;
}

function getNextPlayer(state: ValidationState, playerId: string): string {
  const playerIds = state.players.map((p) => p.id);
  const seatOrder = activeSeatOrder(CLOCKWISE_SEAT_ORDER, playerIds);
  return nextInSeatOrder(seatOrder, playerId);
}

function buildScoreboard(
  state: ValidationState,
  projected: ProjectedPiles
): Scoreboard {
  const players = state.players;
  const rows = players.length + 1;
  const cols = 2;

  const cells: Scoreboard["cells"] = [
    { row: 0, col: 0, text: phrase("Player"), role: "header", align: "left" },
    { row: 0, col: 1, text: phrase("Cards"), role: "header", align: "right" },
  ];

  players.forEach((p, i: number) => {
    const handId = `${p.id}-hand`;
    const count = projected[handId]?.size ?? state.piles[handId]?.size ?? 0;
    cells.push({
      row: i + 1,
      col: 0,
      text: seatText(p.id),
      role: "header",
      align: "left",
    });
    cells.push({
      row: i + 1,
      col: 1,
      text: String(count),
      align: "right",
    });
  });

  return {
    id: "ristiseiska-counts",
    title: phrase("Cards in hand"),
    rows,
    cols,
    cells,
  };
}

function dealFromDeck(
  state: ValidationState,
  rulesState: RistiseiskaRulesState
): EngineEvent[] {
  const totalCards = Object.keys(state.allCards).length;
  if (totalCards !== 52) {
    throw new Error(
      `Ristiseiska: expected 52 cards in deck registry (found ${totalCards})`
    );
  }
  const engineEvents: EngineEvent[] = gatherAllCards(state);

  const shuffledCardIds = shuffleAllCards(state, 0, "RISTISEISKA");

  const playerIds = state.players.map((p) => p.id);
  const hands = playerIds.map((pid) => `${pid}-hand`);
  const cardsPerPlayer = Math.ceil(shuffledCardIds.length / hands.length);
  const { events: dealEvents } = distributeRoundRobin(
    shuffledCardIds,
    hands,
    cardsPerPlayer
  );
  engineEvents.push(...dealEvents);

  let starter: string | null = null;
  shuffledCardIds.forEach((cardId: number, idx: number) => {
    const card = state.allCards[cardId];
    if (card && card.suit === "clubs" && card.rank === "7") {
      starter = playerIds[idx % playerIds.length];
    }
  });

  engineEvents.push({
    type: "set-rules-state",
    rulesState: {
      ...rulesState,
      hasDealt: true,
      phase: "playing",
      starter,
      result: null,
    },
  });

  engineEvents.push({
    type: "set-current-player",
    player: starter ?? "P1",
  });

  return engineEvents;
}

type SuitRanks = Record<Suit, Set<string>>;

function collectTableRanks(state: ValidationState): SuitRanks {
  const perSuit: SuitRanks = {
    clubs: new Set(),
    diamonds: new Set(),
    hearts: new Set(),
    spades: new Set(),
  };

  for (const suit of SUITS) {
    const pileId = getSuitPileId(suit);
    const pile = state.piles[pileId];
    if (!pile || !pile.cards) continue;
    for (const card of pile.cards) {
      perSuit[suit].add(card.rank);
    }
  }

  return perSuit;
}

function hasSevenOfClubsOnTable(tableRanks: SuitRanks): boolean {
  return tableRanks.clubs.has("7");
}

function isCardPlayable(
  card: { rank: string; suit: string },
  tableRanks: SuitRanks,
  clubsSevenPlayed: boolean,
  aceEnds: Partial<Record<Suit, AceEnd>>
): boolean {
  const suit = card.suit as Suit;
  if (!SUITS.includes(suit)) return false;

  const ranksForSuit = tableRanks[suit];

  if (!clubsSevenPlayed) {
    return card.suit === "clubs" && card.rank === "7";
  }

  if (ranksForSuit.size === 0) {
    return card.rank === "7";
  }

  if (card.rank === "7") {
    return true;
  }

  if (!ranksForSuit.has("7")) {
    return false;
  }

  if (card.rank === "6") {
    return true;
  }

  if (card.rank === "8") {
    return ranksForSuit.has("6");
  }

  // After the 7 come the 6 and then the 8; only then does the suit grow at
  // either end, so the 5 waits for the 8 as well as the 6.
  if (card.rank === "5") {
    return ranksForSuit.has("6") && ranksForSuit.has("8");
  }

  if (["4", "3", "2"].includes(card.rank)) {
    const rankIndex = RANK_ORDER.indexOf(card.rank);
    const higherRank = RANK_ORDER[rankIndex + 1];
    return ranksForSuit.has(higherRank);
  }

  if (["9", "10", "J", "Q", "K"].includes(card.rank)) {
    const rankIndex = RANK_ORDER.indexOf(card.rank);
    const lowerRank = RANK_ORDER[rankIndex - 1];
    return ranksForSuit.has(lowerRank);
  }

  if (card.rank === "A") {
    const end = aceEnds[suit];
    if (end === "low") return ranksForSuit.has("2");
    if (end === "high") return ranksForSuit.has("K");
    return ranksForSuit.has("2") || ranksForSuit.has("K");
  }

  return false;
}

function listPlayableMoveIntents(
  state: ValidationState,
  playerId: string
): ClientIntent[] {
  const intents: ClientIntent[] = [];
  const handPileId = `${playerId}-hand`;
  const handPile = state.piles[handPileId];
  if (!handPile || !handPile.cards) {
    return intents;
  }

  const tableRanks = collectTableRanks(state);
  const clubsSevenDown = hasSevenOfClubsOnTable(tableRanks);
  const aceEnds = readRulesState(state.rulesState).aceEnds ?? {};

  for (const card of handPile.cards) {
    if (isCardPlayable(card, tableRanks, clubsSevenDown, aceEnds)) {
      intents.push({
        type: "move",
        gameId: state.gameId,
        playerId,
        fromPileId: handPileId,
        toPileId: getSuitPileId(card.suit),
        cardId: card.id,
      });
    }
  }

  return intents;
}

export const ristiseiskaRules: GameRuleModule = {
  evaluateForSeat(state, seat) {
    // A race to empty the hand, so the standing is the cards left against
    // the opponent nearest to going out.
    const left = (pid: string) => cardsOf(state, `${pid}-hand`).length;
    const others = state.players
      .map((player) => player.id)
      .filter((pid) => pid !== seat);
    const fewest = Math.min(...others.map(left));
    return standingFromLead(fewest - left(seat), 3);
  },

  listLegalIntentsForPlayer(
    state: ValidationState,
    playerId: string
  ): ClientIntent[] {
    const intents: ClientIntent[] = [];
    const rulesState = readRulesState(state.rulesState);

    const gameId = state.gameId;

    if (!rulesState.hasDealt) {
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

    if (
      state.winner ||
      !state.currentPlayer ||
      state.currentPlayer !== playerId
    ) {
      return intents;
    }

    if (rulesState.aceChoice) {
      return Object.keys(ACE_ACTIONS).map((action) => ({
        type: "action",
        gameId,
        playerId,
        action,
      }));
    }

    const candidates: ClientIntent[] = [];
    candidates.push({ type: "action", gameId, playerId, action: "pass" });

    const handPileId = `${playerId}-hand`;
    const handPile = state.piles[handPileId];
    if (handPile && handPile.cards) {
      for (const card of handPile.cards) {
        candidates.push({
          type: "move",
          gameId,
          playerId,
          fromPileId: handPileId,
          toPileId: getSuitPileId(card.suit),
          cardId: card.id,
        });
      }
    }

    for (const c of candidates) {
      if (this.validate(state, c).valid) {
        intents.push(c);
      }
    }

    return intents;
  },

  deriveTurnPromptForView(gameState) {
    const choice = readRulesState(gameState.rulesState).aceChoice;
    return choice
      ? phrase("choose which end the Ace of {suit} goes on", {
          suit: getSuitSymbol(choice.suit),
        })
      : null;
  },

  deriveDisplay(state: ValidationState) {
    const choosing = readRulesState(state.rulesState).aceChoice;
    return {
      actions: isOver(state)
        ? EMPTY_ACTIONS
        : choosing
          ? ACE_CHOICE_ACTIONS
          : PASS_ACTIONS,
      scoreboards: [buildScoreboard(state, projectPilesAfterEvents(state, []))],
    };
  },

  validate(state: ValidationState, intent: ClientIntent): ValidationResult {
    const engineEvents: EngineEvent[] = [];
    const rulesState = readRulesState(state.rulesState);

    if (!rulesState.hasDealt) {
      if (intent.type === "action" && intent.action === "start-game") {
        engineEvents.push(...dealFromDeck(state, rulesState));
        return { valid: true, reason: null, engineEvents };
      }
      return {
        valid: false,
        reason: phrase("The game hasn't started yet."),
        engineEvents: [],
      };
    }

    if (state.winner) {
      return {
        valid: false,
        reason: phrase("The game is over."),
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

    const choice = rulesState.aceChoice;
    if (choice) {
      const end =
        intent.type === "action" ? ACE_ACTIONS[intent.action] : undefined;
      if (!end) {
        return {
          valid: false,
          reason: phrase(
            "Choose first which end the Ace of this suit goes on."
          ),
          engineEvents: [],
        };
      }
      const next: RistiseiskaRulesState = {
        ...rulesState,
        aceEnds: { ...rulesState.aceEnds, [choice.suit]: end },
      };
      delete next.aceChoice;
      engineEvents.push(
        { type: "set-rules-state", rulesState: next },
        {
          type: "set-current-player",
          player: getNextPlayer(state, intent.playerId),
        }
      );
      return { valid: true, reason: null, engineEvents };
    }

    if (intent.type === "action") {
      if (intent.action !== "pass") {
        return {
          valid: false,
          reason: phrase("That isn't possible right now."),
          engineEvents: [],
        };
      }

      const availableMoves = listPlayableMoveIntents(state, intent.playerId);
      if (availableMoves.length > 0) {
        return {
          valid: false,
          reason: phrase(
            "You can play a card, so you can't pass. Look for a 7 or a card next to one on the table."
          ),
          engineEvents: [],
        };
      }

      engineEvents.push({
        type: "set-current-player",
        player: getNextPlayer(state, intent.playerId),
      });

      return { valid: true, reason: null, engineEvents };
    }

    if (intent.type !== "move") {
      return {
        valid: false,
        reason: phrase("That isn't possible right now."),
        engineEvents: [],
      };
    }

    const fromPile = state.piles[intent.fromPileId];
    const toPile = state.piles[intent.toPileId];
    if (!fromPile || !fromPile.cards || fromPile.ownerId !== intent.playerId) {
      return {
        valid: false,
        reason: phrase("Play a card from your own hand."),
        engineEvents: [],
      };
    }
    if (!toPile || !SUITS.includes(toPile.id.replace("-table", "") as Suit)) {
      return {
        valid: false,
        reason: phrase("Play the card onto its own suit's pile on the table."),
        engineEvents: [],
      };
    }

    // Engine guarantees card exists in source pile
    const movedCard = fromPile.cards.find((card) => card.id === intent.cardId)!;

    const tableRanks = collectTableRanks(state);
    const clubsSevenDown = hasSevenOfClubsOnTable(tableRanks);
    if (
      !isCardPlayable(
        movedCard,
        tableRanks,
        clubsSevenDown,
        rulesState.aceEnds ?? {}
      )
    ) {
      return {
        valid: false,
        reason: clubsSevenDown
          ? phrase(
              "That card doesn't fit yet. Play a 7, or a card next to one already on the table. The 6 comes before the 8, the 8 before the 5, and the Ace goes on once the end chosen for it is finished."
            )
          : phrase("The 7♣ must be played first."),
        engineEvents: [],
      };
    }

    if (getSuitPileId(movedCard.suit) !== intent.toPileId) {
      return {
        valid: false,
        reason: phrase("Play the card onto its own suit's pile on the table."),
        engineEvents: [],
      };
    }

    engineEvents.push({
      type: "move-cards",
      fromPileId: intent.fromPileId,
      toPileId: intent.toPileId,
      cardIds: [movedCard.id],
    });

    const projected = projectPilesAfterEvents(state, engineEvents);
    const nextHand = projected[`${intent.playerId}-hand`];
    if (nextHand && nextHand.size === 0) {
      engineEvents.push({
        type: "set-winner",
        winner: intent.playerId,
      });
      engineEvents.push({
        type: "set-rules-state",
        rulesState: {
          ...rulesState,
          phase: "ended",
          result: intent.playerId,
        },
      });
      engineEvents.push({
        type: "set-current-player",
        player: null,
      });
    } else {
      // Finnish Wikipedia: "Pelaaja, joka pääsee ensimmäisenä päättämään
      // kakkosella tai kuninkaalla, saa valita mihin päähän ässä laitetaan."
      const suit = movedCard.suit as Suit;
      const finishesFirstEnd =
        (movedCard.rank === "2" || movedCard.rank === "K") &&
        !rulesState.aceEnds?.[suit];
      engineEvents.push({
        type: "set-current-player",
        player: finishesFirstEnd
          ? intent.playerId
          : getNextPlayer(state, intent.playerId),
      });
      engineEvents.push({
        type: "set-rules-state",
        rulesState: {
          ...rulesState,
          phase: "playing",
          ...(finishesFirstEnd
            ? { aceChoice: { suit, player: intent.playerId } }
            : {}),
        },
      });
    }

    return { valid: true, reason: null, engineEvents };
  },
};

export const ristiseiskaPlugin: GamePlugin = {
  id: "ristiseiska",
  ruleModule: ristiseiskaRules,
  validationHints: (() => {
    const hints: ValidationHints = {
      sharedPileIds: [
        "deck",
        "clubs-table",
        "diamonds-table",
        "hearts-table",
        "spades-table",
      ],
      isPileAlwaysVisibleToRules: (pid) => pid.endsWith("-hand"),
    };
    return hints;
  })(),
};

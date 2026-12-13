/**
 * Canonical Podkidnoy Durak game rules (deterministic TypeScript implementation).
 *
 * Podkidnoy Durak uses a 36-card deck (ranks 6-Ace).
 * Rules based on https://www.pagat.com/beating/podkidnoy_durak.html
 */
import type {
  GameRuleModule,
  GamePlugin,
  ValidationHints,
} from "../interface.js";
import type { ValidationState } from "../../validation-state.js";
import type {
  ClientIntent,
  Scoreboard,
  ScoreboardCell,
} from "../../../../shared/schemas.js";
import type {
  ValidationResult,
  EngineEvent,
} from "../../../../shared/validation.js";
import { getSuitSymbol, formatCard } from "../../util/card-notation.js";
import { markUnused, projectPilesAfterEvents } from "../util/piles.js";
import { gatherAllCards, distributeRoundRobin } from "../util/dealing.js";
import { cardsOf, standingFromLead } from "../util/standing.js";
import {
  phrase,
  seatRef,
  seatText,
  type Text,
} from "../../../../shared/phrase.js";

interface DurakRulesState {
  hasDealt: boolean;
  trumpSuit: string | null;
  attackerId: string | null;
  defenderId: string | null;
  result: Text | null;
  // Bout tracks cards played in the current bout
  bout: Array<{
    attackCardId: number;
    attackRank: string;
    attackSuit: string;
    defenseCardId: number | null;
    defenseRank?: string;
    defenseSuit?: string;
  }>;
  // The defender has given up the bout; the attacker may still add cards
  // before the defender takes the table.
  taking: boolean;
  // Who was dealt or drew the six of trumps and may still exchange it for the
  // face-up trump; null once it is played or exchanged.
  trumpSixHolder: string | null;
}

const RANK_MAP: Record<string, number> = {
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

function getRank(rankStr: string): number {
  return RANK_MAP[rankStr] || 0;
}

function getOtherPlayer(current: string): string {
  return current === "P1" ? "P2" : "P1";
}

function deriveActions(state: ValidationState) {
  const rulesState = state.rulesState as DurakRulesState;
  const playerId = state.currentPlayer;
  if (!rulesState.hasDealt || !playerId || state.winner)
    return { rows: 0, cols: 0, cells: [] };

  const cells = [];
  if (rulesState.attackerId === playerId) {
    const canDone =
      rulesState.taking ||
      (rulesState.bout.length > 0 &&
        rulesState.bout.every((b) => b.defenseCardId !== null));
    cells.push({
      id: "done",
      label: phrase("Done"),
      enabled: canDone,
      row: 0,
      col: 0,
    });
  } else if (rulesState.defenderId === playerId) {
    const canTake =
      !rulesState.taking &&
      rulesState.bout.some((b) => b.defenseCardId === null);
    cells.push({
      id: "take",
      label: phrase("Take cards"),
      enabled: canTake,
      row: 0,
      col: 0,
    });
  }

  if (canExchangeTrumpSix(state, playerId)) {
    cells.push({
      id: "exchange-trump",
      label: phrase("Exchange the six of trumps"),
      enabled: true,
      row: 0,
      col: 1,
    });
  }

  return { rows: 1, cols: cells.length, cells };
}

function trumpSixId(state: ValidationState, trumpSuit: string | null) {
  const six = Object.values(state.allCards).find(
    (card) => card.rank === "6" && card.suit === trumpSuit
  );
  return six?.id ?? null;
}

function canExchangeTrumpSix(state: ValidationState, playerId: string) {
  const rulesState = state.rulesState as DurakRulesState;
  if (rulesState.trumpSixHolder !== playerId) return false;
  if ((state.piles["trump-card"]?.size ?? 0) === 0) return false;
  const sixId = trumpSixId(state, rulesState.trumpSuit);
  return (
    state.piles[`${playerId}-hand`]?.cards?.some((c) => c.id === sixId) ?? false
  );
}

function buildScoreboard(
  state: ValidationState,
  projected: Record<string, { size: number }>,
  rulesState: DurakRulesState
): Scoreboard {
  const p1Count =
    projected["P1-hand"]?.size ?? state.piles["P1-hand"]?.size ?? 0;
  const p2Count =
    projected["P2-hand"]?.size ?? state.piles["P2-hand"]?.size ?? 0;
  const deckCount = projected["deck"]?.size ?? state.piles["deck"]?.size ?? 0;
  const trumpPileCount =
    projected["trump-card"]?.size ?? state.piles["trump-card"]?.size ?? 0;
  const totalStock = deckCount + trumpPileCount;

  const trumpText = rulesState.trumpSuit
    ? getSuitSymbol(rulesState.trumpSuit)
    : phrase("None");

  const cells: ScoreboardCell[] = [
    { row: 0, col: 0, text: phrase("Item"), role: "header", align: "left" },
    { row: 0, col: 1, text: phrase("Value"), role: "header", align: "right" },
    { row: 1, col: 0, text: phrase("Trump"), role: "body", align: "left" },
    { row: 1, col: 1, text: trumpText, align: "right" },
    { row: 2, col: 0, text: phrase("Attacker"), role: "body", align: "left" },
    {
      row: 2,
      col: 1,
      text: rulesState.attackerId
        ? seatText(rulesState.attackerId)
        : phrase("None"),
      align: "right",
    },
    { row: 3, col: 0, text: phrase("Defender"), role: "body", align: "left" },
    {
      row: 3,
      col: 1,
      text: rulesState.defenderId
        ? seatText(rulesState.defenderId)
        : phrase("None"),
      align: "right",
    },
    {
      row: 4,
      col: 0,
      text: phrase("Hand ({player})", { player: seatRef("P1") }),
      role: "body",
      align: "left",
    },
    { row: 4, col: 1, text: String(p1Count), align: "right" },
    {
      row: 5,
      col: 0,
      text: phrase("Hand ({player})", { player: seatRef("P2") }),
      role: "body",
      align: "left",
    },
    { row: 5, col: 1, text: String(p2Count), align: "right" },
    { row: 6, col: 0, text: phrase("Deck"), role: "body", align: "left" },
    { row: 6, col: 1, text: String(totalStock), align: "right" },
  ];

  return {
    id: "durak-main",
    title: phrase("Game status"),
    rows: 7,
    cols: 2,
    cells,
  };
}

function canBeatCard(
  attack: { rank: string; suit: string },
  defend: { rank: string; suit: string },
  trumpSuit: string
): boolean {
  if (defend.suit === attack.suit) {
    return getRank(defend.rank) > getRank(attack.rank);
  }
  return defend.suit === trumpSuit;
}

function dealFromDeck(state: ValidationState): EngineEvent[] {
  const totalCards = Object.keys(state.allCards).length;
  if (totalCards !== 36) {
    throw new Error(
      `Durak: expected 36 cards in deck registry (found ${totalCards})`
    );
  }
  const deck = state.piles["deck"];
  if (!deck?.cards || deck.cards.length !== totalCards) {
    throw new Error(
      `Durak: deck must expose all ${totalCards} cards before dealing`
    );
  }
  const deckCardIds = deck.cards.map((c) => c.id);
  const engineEvents: EngineEvent[] = gatherAllCards(state);

  const { events: dealEvents } = distributeRoundRobin(
    deckCardIds,
    ["P1-hand", "P2-hand"],
    6
  );
  engineEvents.push(...dealEvents);

  const trumpCardId = deckCardIds[deckCardIds.length - 1];
  const trumpCard = state.allCards[trumpCardId];
  const trumpSuit = trumpCard.suit;

  engineEvents.push({
    type: "move-cards",
    fromPileId: "deck",
    toPileId: "trump-card",
    cardIds: [trumpCardId],
  });
  if (state.pileProperties?.["trump-card"]?.unused) {
    engineEvents.push(markUnused(state, ["trump-card"], false));
  }

  const p1Hand = deckCardIds
    .slice(0, 12)
    .filter((_, i) => i % 2 === 0)
    .map((id) => state.allCards[id]);
  const p2Hand = deckCardIds
    .slice(0, 12)
    .filter((_, i) => i % 2 !== 0)
    .map((id) => state.allCards[id]);

  const getLowestTrump = (hand: { rank: string; suit: string }[]) => {
    const trumps = hand
      .filter((c) => c.suit === trumpSuit)
      .map((c) => getRank(c.rank));
    return trumps.length > 0 ? Math.min(...trumps) : 999;
  };

  const p1Lowest = getLowestTrump(p1Hand);
  const p2Lowest = getLowestTrump(p2Hand);

  const attackerId = p1Lowest <= p2Lowest ? "P1" : "P2";
  const holdsSix = (hand: { rank: string; suit: string }[]) =>
    hand.some((c) => c.rank === "6" && c.suit === trumpSuit);
  const trumpSixHolder = holdsSix(p1Hand)
    ? "P1"
    : holdsSix(p2Hand)
      ? "P2"
      : null;

  const nextRulesState: DurakRulesState = {
    hasDealt: true,
    trumpSuit,
    attackerId,
    defenderId: getOtherPlayer(attackerId),
    result: null,
    bout: [],
    taking: false,
    trumpSixHolder,
  };

  engineEvents.push({ type: "set-rules-state", rulesState: nextRulesState });
  engineEvents.push({ type: "set-current-player", player: attackerId });

  return engineEvents;
}

function drawCards(
  state: ValidationState,
  attackerId: string,
  defenderId: string,
  attackerHandSize: number,
  defenderHandSize: number
): EngineEvent[] {
  const events: EngineEvent[] = [];
  const deck = state.piles["deck"];
  const trumpPile = state.piles["trump-card"];

  const deckCards = deck?.cards?.map((c) => c.id) || [];
  const trumpCards = trumpPile?.cards?.map((c) => c.id) || [];
  const allStockCards = [...deckCards, ...trumpCards];

  if (allStockCards.length === 0) return [];

  const players = [attackerId, defenderId];
  const handSizes = {
    [attackerId]: attackerHandSize,
    [defenderId]: defenderHandSize,
  };
  let stockIndex = 0;

  for (const pid of players) {
    const handId = `${pid}-hand`;
    const currentSize = handSizes[pid];
    const toDraw = Math.max(0, 6 - currentSize);

    for (let i = 0; i < toDraw && stockIndex < allStockCards.length; i++) {
      const cardId = allStockCards[stockIndex++];
      const fromPileId = deckCards.includes(cardId) ? "deck" : "trump-card";
      events.push({
        type: "move-cards",
        fromPileId,
        toPileId: handId,
        cardIds: [cardId],
      });
    }
  }
  // The trump under the talon is drawn last; its place stays empty.
  if (trumpCards.length > 0 && stockIndex === allStockCards.length) {
    events.push(markUnused(state, ["trump-card"], true));
  }

  return events;
}

function boutCardIds(rulesState: DurakRulesState): [number, ...number[]] {
  return rulesState.bout.flatMap((b) =>
    b.defenseCardId === null
      ? [b.attackCardId]
      : [b.attackCardId, b.defenseCardId]
  ) as [number, ...number[]];
}

/**
 * Ends the bout: the table goes to the discard pile (beaten off) or into the
 * defender's hand (taken), both players refill, and the next attacker leads.
 * Returns the next attacker.
 */
function endBout(
  state: ValidationState,
  rulesState: DurakRulesState,
  events: EngineEvent[],
  taken: boolean
): string {
  const attackerId = rulesState.attackerId!;
  const defenderId = rulesState.defenderId!;
  events.push({
    type: "move-cards",
    fromPileId: "table",
    toPileId: taken ? `${defenderId}-hand` : "discard",
    cardIds: boutCardIds(rulesState),
  });
  const projected = projectPilesAfterEvents(state, events);
  const draws = drawCards(
    state,
    attackerId,
    defenderId,
    projected[`${attackerId}-hand`].size,
    projected[`${defenderId}-hand`].size
  );
  events.push(...draws);

  const sixId = trumpSixId(state, rulesState.trumpSuit);
  for (const draw of draws) {
    if (
      draw.type === "move-cards" &&
      draw.fromPileId === "deck" &&
      sixId !== null &&
      draw.cardIds.includes(sixId)
    ) {
      rulesState.trumpSixHolder = draw.toPileId.replace("-hand", "");
    }
  }

  const nextAttacker = taken ? attackerId : defenderId;
  rulesState.attackerId = nextAttacker;
  rulesState.defenderId = getOtherPlayer(nextAttacker);
  rulesState.bout = [];
  rulesState.taking = false;
  return nextAttacker;
}

/**
 * Whether the attacker can't add another card for reasons visible to both
 * players, so the bout needs no further decision from them.
 */
function attackerCannotAdd(
  state: ValidationState,
  rulesState: DurakRulesState,
  events: EngineEvent[]
): boolean {
  const projected = projectPilesAfterEvents(state, events);
  const unbeaten = rulesState.bout.filter(
    (b) => b.defenseCardId === null
  ).length;
  return (
    projected[`${rulesState.attackerId}-hand`].size === 0 ||
    rulesState.bout.length >= 6 ||
    unbeaten >= projected[`${rulesState.defenderId}-hand`].size
  );
}

export const durakRules: GameRuleModule = {
  evaluateForSeat(state, seat) {
    const rulesState = state.rulesState as Partial<DurakRulesState> | undefined;
    const trumpSuit = rulesState?.trumpSuit ?? null;
    const stockEmpty =
      cardsOf(state, "deck").length + cardsOf(state, "trump-card").length === 0;
    // Each card held is a card still to shed; a strong one (a trump, a high
    // rank) costs less, and less again once the stock is gone and hands are
    // played out rather than refilled.
    const strengthWeight = stockEmpty ? 0.4 : 0.2;
    const burden = (pid: string) =>
      cardsOf(state, `${pid}-hand`).reduce((sum, card) => {
        const strength =
          (getRank(card.rank) - 6) / 8 + (card.suit === trumpSuit ? 1 : 0);
        return sum + 1 - strengthWeight * strength;
      }, 0);
    return standingFromLead(burden(getOtherPlayer(seat)) - burden(seat), 3);
  },

  listLegalIntentsForPlayer(
    state: ValidationState,
    playerId: string
  ): ClientIntent[] {
    const intents: ClientIntent[] = [];
    const rulesState = state.rulesState as DurakRulesState;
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

    if (state.winner || state.currentPlayer !== playerId) return intents;

    const hand = state.piles[`${playerId}-hand`];
    if (!hand || !hand.cards) return intents;

    const candidates: ClientIntent[] = [];

    candidates.push({ type: "action", gameId, playerId, action: "done" });
    candidates.push({ type: "action", gameId, playerId, action: "take" });
    candidates.push({
      type: "action",
      gameId,
      playerId,
      action: "exchange-trump",
    });

    for (const card of hand.cards) {
      candidates.push({
        type: "move",
        gameId,
        playerId,
        fromPileId: `${playerId}-hand`,
        toPileId: "table",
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

  deriveDisplay(state: ValidationState) {
    const rulesState = state.rulesState as DurakRulesState;
    return {
      actions: deriveActions(state),
      scoreboards: [
        buildScoreboard(state, projectPilesAfterEvents(state, []), rulesState),
      ],
    };
  },

  validate(state: ValidationState, intent: ClientIntent): ValidationResult {
    const engineEvents: EngineEvent[] = [];
    const rulesState = state.rulesState as DurakRulesState;

    if (!rulesState?.hasDealt) {
      if (intent.type === "action" && intent.action === "start-game") {
        return { valid: true, engineEvents: dealFromDeck(state) };
      }
      return {
        valid: false,
        reason: phrase("The game hasn't started yet."),
        engineEvents: [],
      };
    }

    if (state.winner)
      return {
        valid: false,
        reason: phrase("The game is over."),
        engineEvents: [],
      };
    if (state.currentPlayer !== intent.playerId)
      return {
        valid: false,
        reason: phrase("It's not your turn yet."),
        engineEvents: [],
      };

    const attackerId = rulesState.attackerId!;
    const defenderId = rulesState.defenderId!;
    const isAttacker = intent.playerId === attackerId;
    const isDefender = intent.playerId === defenderId;

    const nextRulesState: DurakRulesState = {
      ...rulesState,
      taking: rulesState.taking ?? false,
      trumpSixHolder: rulesState.trumpSixHolder ?? null,
    };
    let nextPlayer = state.currentPlayer;
    let boutEnded = false;

    if (intent.type === "move") {
      if (intent.fromPileId !== `${intent.playerId}-hand`) {
        return {
          valid: false,
          reason: phrase("Play a card from your hand."),
          engineEvents: [],
        };
      }
      const fromPile = state.piles[intent.fromPileId];
      // Engine guarantees card exists in source pile
      const card = fromPile.cards!.find((c) => c.id === intent.cardId)!;

      if (card.id === trumpSixId(state, nextRulesState.trumpSuit)) {
        nextRulesState.trumpSixHolder = null;
      }
      if (isAttacker) {
        if (
          !nextRulesState.taking &&
          nextRulesState.bout.some((b) => b.defenseCardId === null)
        ) {
          return {
            valid: false,
            reason: phrase("Wait for the defender to beat your last card."),
            engineEvents: [],
          };
        }
        if (nextRulesState.bout.length > 0) {
          const ranksOnTable = new Set<string>();
          nextRulesState.bout.forEach((b) => {
            ranksOnTable.add(b.attackRank);
            if (b.defenseRank) ranksOnTable.add(b.defenseRank);
          });
          if (!ranksOnTable.has(card.rank)) {
            const ranks = Array.from(ranksOnTable).join(", ");
            return {
              valid: false,
              reason: phrase(
                "Add only a card of a rank already on the table ({ranks}), or press Done to end the bout.",
                { ranks }
              ),
              engineEvents: [],
            };
          }
        }
        if (nextRulesState.bout.length >= 6) {
          return {
            valid: false,
            reason: phrase("A bout has at most 6 attacks."),
            engineEvents: [],
          };
        }
        // Unbeaten attacks may not outnumber the defender's cards; beaten
        // ones already left the hand, so they don't count against it.
        const defenderHandSize = state.piles[`${defenderId}-hand`].size;
        const unbeaten = nextRulesState.bout.filter(
          (attack) => attack.defenseCardId === null
        ).length;
        if (unbeaten >= defenderHandSize) {
          return {
            valid: false,
            reason: phrase(
              "You can't attack with more cards than the defender holds."
            ),
            engineEvents: [],
          };
        }

        engineEvents.push({
          type: "move-cards",
          fromPileId: intent.fromPileId,
          toPileId: "table",
          cardIds: [card.id],
        });
        nextRulesState.bout = [
          ...nextRulesState.bout,
          {
            attackCardId: card.id,
            attackRank: card.rank,
            attackSuit: card.suit,
            defenseCardId: null,
          },
        ];
        if (!nextRulesState.taking) {
          nextPlayer = defenderId;
        } else if (attackerCannotAdd(state, nextRulesState, engineEvents)) {
          nextPlayer = endBout(state, nextRulesState, engineEvents, true);
          boutEnded = true;
        }
      } else if (isDefender) {
        if (nextRulesState.taking) {
          return {
            valid: false,
            reason: phrase("It's not your turn yet."),
            engineEvents: [],
          };
        }
        const activeAttack = nextRulesState.bout.find(
          (b) => b.defenseCardId === null
        );
        if (!activeAttack)
          return {
            valid: false,
            reason: phrase("There is no attack card to beat."),
            engineEvents: [],
          };

        if (
          !canBeatCard(
            { rank: activeAttack.attackRank, suit: activeAttack.attackSuit },
            { rank: card.rank, suit: card.suit },
            nextRulesState.trumpSuit!
          )
        ) {
          return {
            valid: false,
            reason: phrase(
              "That card can't beat the {card}. Play a higher card of the same suit, or a trump ({trump}).",
              {
                card: formatCard(
                  activeAttack.attackRank,
                  activeAttack.attackSuit
                ),
                trump: getSuitSymbol(nextRulesState.trumpSuit!),
              }
            ),
            engineEvents: [],
          };
        }

        engineEvents.push({
          type: "move-cards",
          fromPileId: intent.fromPileId,
          toPileId: "table",
          cardIds: [card.id],
        });
        nextRulesState.bout = nextRulesState.bout.map((b) =>
          b.attackCardId === activeAttack.attackCardId
            ? {
                ...b,
                defenseCardId: card.id,
                defenseRank: card.rank,
                defenseSuit: card.suit,
              }
            : b
        );
        nextPlayer = attackerId;
        if (attackerCannotAdd(state, nextRulesState, engineEvents)) {
          nextPlayer = endBout(state, nextRulesState, engineEvents, false);
          boutEnded = true;
        }
      }
    } else if (intent.type === "action") {
      if (intent.action === "exchange-trump") {
        if (!canExchangeTrumpSix(state, intent.playerId)) {
          return {
            valid: false,
            reason: phrase(
              "Only the player dealt or drawing the six of trumps may exchange it for the face-up trump, while the talon lasts."
            ),
            engineEvents: [],
          };
        }
        const sixId = trumpSixId(state, nextRulesState.trumpSuit)!;
        const faceUp = state.piles["trump-card"].cards![0];
        engineEvents.push(
          {
            type: "announce",
            announceKind: "action",
            text: phrase(
              "{player} exchanges the six of trumps for the {card}.",
              {
                player: seatRef(intent.playerId),
                card: formatCard(faceUp.rank, faceUp.suit),
              }
            ),
            anchor: { type: "pile", pileId: "trump-card" },
          },
          {
            type: "move-cards",
            fromPileId: "trump-card",
            toPileId: `${intent.playerId}-hand`,
            cardIds: [faceUp.id],
          },
          {
            type: "move-cards",
            fromPileId: `${intent.playerId}-hand`,
            toPileId: "trump-card",
            cardIds: [sixId],
          }
        );
        nextRulesState.trumpSixHolder = null;
      } else if (intent.action === "done" && isAttacker) {
        if (nextRulesState.taking) {
          nextPlayer = endBout(state, nextRulesState, engineEvents, true);
        } else {
          if (
            nextRulesState.bout.length === 0 ||
            nextRulesState.bout.some((b) => b.defenseCardId === null)
          ) {
            return {
              valid: false,
              reason: phrase(
                "You can end the bout once every attack card is beaten."
              ),
              engineEvents: [],
            };
          }
          nextPlayer = endBout(state, nextRulesState, engineEvents, false);
        }
        boutEnded = true;
      } else if (
        intent.action === "take" &&
        isDefender &&
        !nextRulesState.taking &&
        nextRulesState.bout.some((b) => b.defenseCardId === null)
      ) {
        engineEvents.push({
          type: "announce",
          announceKind: "action",
          text: phrase("{player} takes the cards.", {
            player: seatRef(defenderId),
          }),
          anchor: { type: "pile", pileId: "table" },
        });
        nextRulesState.taking = true;
        nextPlayer = attackerId;
        if (attackerCannotAdd(state, nextRulesState, engineEvents)) {
          nextPlayer = endBout(state, nextRulesState, engineEvents, true);
          boutEnded = true;
        }
      } else {
        const guidance = isAttacker
          ? phrase(
              "As the attacker, add a card of a rank on the table, or press Done to end the bout."
            )
          : phrase(
              "As the defender, beat the attack card, or press Take cards to pick up the table."
            );
        return { valid: false, reason: guidance, engineEvents: [] };
      }
    }

    engineEvents.push({ type: "set-rules-state", rulesState: nextRulesState });
    engineEvents.push({ type: "set-current-player", player: nextPlayer || "" });

    // The game can end only when a bout ends.
    if (!boutEnded) return { valid: true, engineEvents };
    const finalProjected = projectPilesAfterEvents(state, engineEvents);
    const deckSize = finalProjected["deck"].size;
    const trumpSize = finalProjected["trump-card"].size;
    const p1HandSize = finalProjected["P1-hand"].size;
    const p2HandSize = finalProjected["P2-hand"].size;

    if (deckSize === 0 && trumpSize === 0) {
      if (p1HandSize === 0 && p2HandSize > 0)
        engineEvents.push({ type: "set-winner", winner: "P1" });
      else if (p2HandSize === 0 && p1HandSize > 0)
        engineEvents.push({ type: "set-winner", winner: "P2" });
      else if (p1HandSize === 0 && p2HandSize === 0)
        engineEvents.push({
          type: "set-winner",
          winner: "DRAW",
          outcome: { kind: "tie" },
        });
    }
    return { valid: true, engineEvents };
  },
};

export const durakPlugin: GamePlugin = {
  id: "durak",
  ruleModule: durakRules,
  validationHints: {
    sharedPileIds: ["table", "deck", "trump-card", "discard"],
  } satisfies ValidationHints,
};

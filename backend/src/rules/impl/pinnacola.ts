import { RANK_TO_NUM, wildCardRule, type SimpleCard } from "../util/melds.js";
import type { GameRuleModule, GamePlugin, AiSupport } from "../interface.js";
import type { ValidationState } from "../../validation-state.js";
import type {
  ClientIntent,
  ScoreboardCell,
} from "../../../../shared/schemas.js";
import {
  EngineEvent,
  ValidationResult,
} from "../../../../shared/validation.js";
import { formatCard } from "../../util/card-notation.js";
import { projectPilesAfterEvents, type ProjectedPiles } from "../util/piles.js";
import { points, seatNotes } from "../util/seat-status.js";
import { cardsOf, standingFromLead } from "../util/standing.js";
import {
  phrase,
  seatRef,
  type Phrase,
  type Text,
} from "../../../../shared/phrase.js";
import {
  gatherAllCards,
  shuffleAllCards,
  distributeRoundRobin,
} from "../util/dealing.js";

// Team structure following Canasta pattern
type Team = "A" | "B";
type PinnacolaPhase = "dealing" | "playing" | "ended";
type TurnPhase =
  "must-draw" | "play-or-discard" | "must-meld-deepest" | "must-reuse-joker";

const PLAYERS = ["S", "N", "W", "E"] as const;
/** Play goes round the table, so partners never move back to back. */
const TURN_ORDER = ["S", "W", "N", "E"] as const;

function teamFor(playerId: string): Team {
  return playerId === "S" || playerId === "N" ? "A" : "B";
}

function teamSeats(team: Team): string[] {
  return team === "A" ? ["S", "N"] : ["W", "E"];
}

function teamLabel(team: Team): Text {
  const [a, b] = PLAYERS.filter((p) => teamFor(p) === team);
  return phrase("Team {team} ({a} + {b})", {
    team,
    a: seatRef(a),
    b: seatRef(b),
  });
}

function getOtherPlayer(current: string): string {
  const idx = TURN_ORDER.indexOf(current as (typeof TURN_ORDER)[number]);
  return TURN_ORDER[(idx + 1) % TURN_ORDER.length];
}

/** The match ends once a team has 1500; the higher total wins, level totals tie. */
function matchEndEvent(scores: Record<Team, number>): EngineEvent | null {
  if (scores.A < 1500 && scores.B < 1500) return null;
  if (scores.A === scores.B)
    return { type: "set-winner", winner: null, outcome: { kind: "tie" } };
  const team: Team = scores.A > scores.B ? "A" : "B";
  return {
    type: "set-winner",
    winner: `Team ${team}`,
    outcome: { kind: "won", winners: teamSeats(team) },
  };
}

function getTurnPhaseGuidance(turnPhase: TurnPhase): Phrase {
  switch (turnPhase) {
    case "must-draw":
      return phrase(
        "You must draw a card from the deck or take from the discard pile."
      );
    case "play-or-discard":
      return phrase(
        "You may play cards to your team's melds. When ready, discard a card to end your turn."
      );
    case "must-meld-deepest":
      return phrase(
        "You took from the discard—now you must meld the deepest card you took."
      );
    case "must-reuse-joker":
      return phrase(
        "You replaced a joker—now you must use that joker in another meld immediately."
      );
  }
}

interface PinnacolaRulesState {
  phase: PinnacolaPhase;
  hasDealt: boolean;
  dealNumber: number;
  turnPhase: TurnPhase;
  turnPlayerId: string;
  cardsPlayedToMeldsThisTurn: number[];
  mandatoryMeldCardId: number | null;
  teamScores: Record<Team, number>;
  playersWhoDiscarded: string[];
  result: string | null;
}

const CARD_VALUES: Record<string, number> = {
  JOKER: 25,
  A: 15,
  K: 10,
  Q: 10,
  J: 10,
  "10": 10,
  "9": 10,
  "8": 10,
  "7": 10,
  "6": 10,
  "5": 5,
  "4": 5,
  "3": 5,
  "2": 5,
};

const isWild = wildCardRule("none");

function getCardPoints(card: SimpleCard): number {
  return CARD_VALUES[card.rank] ?? 0;
}

const MELD_SLOT_COUNT = 12;

function getPinnacolaRulesState(
  raw: unknown,
  players: string[]
): PinnacolaRulesState {
  const validPlayers =
    players && players.length === 4 ? players : Array.from(PLAYERS);
  const base: PinnacolaRulesState = {
    phase: "dealing",
    hasDealt: false,
    dealNumber: 0,
    turnPhase: "must-draw",
    turnPlayerId: validPlayers[0],
    cardsPlayedToMeldsThisTurn: [],
    mandatoryMeldCardId: null,
    teamScores: { A: 0, B: 0 },
    playersWhoDiscarded: [],
    result: null,
  };

  if (!raw || typeof raw !== "object") return base;
  const obj = raw as Partial<PinnacolaRulesState>;
  const teamScores =
    obj.teamScores &&
    typeof obj.teamScores === "object" &&
    !Array.isArray(obj.teamScores)
      ? {
          A:
            typeof (obj.teamScores as Record<string, unknown>).A === "number"
              ? (obj.teamScores as Record<string, number>).A
              : base.teamScores.A,
          B:
            typeof (obj.teamScores as Record<string, unknown>).B === "number"
              ? (obj.teamScores as Record<string, number>).B
              : base.teamScores.B,
        }
      : base.teamScores;
  const cardsPlayedToMeldsThisTurn = Array.isArray(
    obj.cardsPlayedToMeldsThisTurn
  )
    ? obj.cardsPlayedToMeldsThisTurn.filter(
        (id): id is number => typeof id === "number"
      )
    : base.cardsPlayedToMeldsThisTurn;
  const playersWhoDiscarded = Array.isArray(obj.playersWhoDiscarded)
    ? obj.playersWhoDiscarded.filter(
        (playerId): playerId is string => typeof playerId === "string"
      )
    : base.playersWhoDiscarded;

  return {
    ...base,
    ...obj,
    cardsPlayedToMeldsThisTurn,
    playersWhoDiscarded,
    teamScores,
  };
}

function meldPileIdsForTeam(team: Team): string[] {
  return Array.from({ length: MELD_SLOT_COUNT }, (_, i) => `${team}-meld-${i}`);
}

interface MeldValidation {
  valid: boolean;
  type?: "set" | "run";
  cardPoints?: number;
  bonusPoints?: number;
  isPinnacola?: boolean; // 7+ clean run
  isPinnacolone?: boolean; // A-K clean run (immediate win)
  isPoker?: boolean; // 4-of-kind natural
  isClean?: boolean; // No wilds
  cardCount?: number;
}

const TWO_TO_KING = [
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
];

/** A-2-...-K-A of one suit, without wild cards: 14 cards. */
function isPinnacoloneCards(cards: SimpleCard[]): boolean {
  if (cards.length !== 14 || cards.some(isWild)) return false;
  if (!cards.every((c) => c.suit === cards[0].suit)) return false;
  const ranks = cards.map((c) => c.rank);
  return (
    ranks.filter((r) => r === "A").length === 2 &&
    TWO_TO_KING.every((r) => ranks.includes(r))
  );
}

function validateMeld(cards: SimpleCard[]): MeldValidation {
  if (cards.length < 3) return { valid: false };

  const wilds = cards.filter(isWild);
  const naturals = cards.filter((c) => !isWild(c));

  // Can't have all wilds (except special cases)
  if (naturals.length === 0) {
    // A tris or a poker of jokers; only the poker earns a bonus.
    if (wilds.length <= 4) {
      const cardPoints = wilds.reduce((sum, c) => sum + getCardPoints(c), 0);
      return {
        valid: true,
        type: "set",
        cardPoints,
        bonusPoints: wilds.length === 4 ? 500 : 0,
        isPoker: wilds.length === 4,
        isClean: false,
        cardCount: wilds.length,
      };
    }
    return { valid: false };
  }

  const isClean = wilds.length === 0;

  // Try SET (Tris/Poker)
  const firstRank = naturals[0].rank;
  const isSet = naturals.every((c) => c.rank === firstRank);
  if (isSet) {
    const suits = new Set(naturals.map((c) => c.suit));
    if (suits.size !== naturals.length) return { valid: false }; // Must be different suits

    const cardPoints = cards.reduce((sum, c) => sum + getCardPoints(c), 0);
    const isPoker = cards.length === 4 && isClean;
    let bonusPoints = 0;

    if (isPoker) {
      // Poker bonuses
      if (firstRank === "A") bonusPoints = 120;
      else if (["K", "Q", "J", "10", "9", "8", "7", "6"].includes(firstRank))
        bonusPoints = 80;
      else bonusPoints = 40; // 2-5
    }

    return {
      valid: true,
      type: "set",
      cardPoints,
      bonusPoints,
      isPoker,
      isClean,
      cardCount: cards.length,
    };
  }

  // Try RUN (Scala)
  const firstSuit = naturals[0].suit;
  if (!naturals.every((c) => c.suit === firstSuit)) return { valid: false };

  // The pinnacolone, a clean run from ace to ace, is the one run that holds
  // a rank twice.
  if (isPinnacoloneCards(cards)) {
    return {
      valid: true,
      type: "run",
      cardPoints: cards.reduce((sum, c) => sum + getCardPoints(c), 0),
      bonusPoints: 1500,
      isPinnacolone: true,
      isPinnacola: true,
      isClean: true,
      cardCount: cards.length,
    };
  }

  // Check sequence with wilds filling gaps
  const checkSequence = (vals: number[]) => {
    vals.sort((a, b) => a - b);
    let gaps = 0;
    for (let i = 0; i < vals.length - 1; i++) {
      const diff = vals[i + 1] - vals[i];
      if (diff === 0) return { valid: false, gaps: 999 };
      gaps += diff - 1;
    }
    return { valid: gaps <= wilds.length, gaps };
  };

  const lowSeq = checkSequence(naturals.map((c) => RANK_TO_NUM[c.rank]));
  const highSeq = naturals.some((c) => c.rank === "A")
    ? checkSequence(
        naturals.map((c) => (c.rank === "A" ? 14 : RANK_TO_NUM[c.rank]))
      )
    : { valid: false };

  if (lowSeq.valid || highSeq.valid) {
    const cardPoints = cards.reduce((sum, c) => sum + getCardPoints(c), 0);

    // Check for Pinnacola (7+ clean run)
    const isPinnacola = isClean && cards.length >= 7;

    return {
      valid: true,
      type: "run",
      cardPoints,
      isPinnacola,
      isClean,
      cardCount: cards.length,
    };
  }

  return { valid: false };
}

function validateMeldOrder(cards: SimpleCard[]): boolean {
  const result = validateMeld(cards);
  if (!result.valid || result.type !== "run") return true;
  if (result.isPinnacolone) {
    return cards.every(
      (c, i) => RANK_TO_NUM[c.rank] === (i === cards.length - 1 ? 1 : i + 1)
    );
  }

  const naturals = cards.filter((c) => !isWild(c));
  if (naturals.length <= 1) return true;

  const hasAce = naturals.some((c) => c.rank === "A");

  const checkOrder = (aceHigh: boolean): boolean => {
    const minValue = aceHigh ? 2 : 1;
    const maxValue = aceHigh ? 14 : 13;
    let startValue: number | null = null;

    for (let i = 0; i < cards.length; i++) {
      const card = cards[i];
      if (isWild(card)) continue;
      const value = card.rank === "A" && aceHigh ? 14 : RANK_TO_NUM[card.rank];
      const candidateStart = value - i;
      if (startValue === null) {
        startValue = candidateStart;
      } else if (candidateStart !== startValue) {
        return false;
      }
    }

    if (startValue === null) {
      return minValue <= maxValue - (cards.length - 1);
    }

    return (
      startValue >= minValue && startValue + (cards.length - 1) <= maxValue
    );
  };

  return hasAce ? checkOrder(false) || checkOrder(true) : checkOrder(false);
}

function formatMeldLabel(pileId: string): Text {
  const match = pileId.match(/^(A|B)-meld-(\d+)$/);
  if (!match) return pileId;
  const index = Number(match[2]);
  return phrase("Meld {id}", { id: `${match[1]}${index + 1}` });
}

function describeMeldIssue(
  cards: SimpleCard[],
  options?: { skipOrderCheck?: boolean }
): Phrase | null {
  if (cards.length < 3) return phrase("A meld must have at least 3 cards.");

  const validation = validateMeld(cards);
  if (!validation.valid) {
    const naturals = cards.filter((c) => !isWild(c));
    if (naturals.length === 0)
      return phrase("A meld cannot be made of wild cards only.");

    const ranks = new Set(naturals.map((c) => c.rank));
    const suits = new Set(naturals.map((c) => c.suit));
    const sameRank = ranks.size === 1;
    const sameSuit = suits.size === 1;

    if (sameRank) {
      if (suits.size !== naturals.length)
        return phrase("A set cannot have two cards of the same suit.");
      return phrase("That isn't a valid set.");
    }
    if (sameSuit) {
      if (ranks.size !== naturals.length)
        return phrase("A run cannot have two cards of the same rank.");
      return phrase("That isn't a valid run.");
    }

    return phrase(
      "A meld must be all the same rank (a set) or the same suit in sequence (a run)."
    );
  }

  // Skip order check when requested (e.g., for AI validation where order is handled automatically)
  if (!options?.skipOrderCheck && !validateMeldOrder(cards)) {
    return phrase(
      "The run is out of order. Arrange the cards in ascending order, with wild cards filling the gaps."
    );
  }

  return null;
}

function isPotentialSet(cards: SimpleCard[]): boolean {
  const naturals = cards.filter((c) => !isWild(c));
  if (naturals.length === 0) return true;

  const rank = naturals[0].rank;
  if (!naturals.every((c) => c.rank === rank)) return false;

  const suits = new Set(naturals.map((c) => c.suit));
  return suits.size === naturals.length;
}

function isPotentialRun(cards: SimpleCard[]): boolean {
  const naturals = cards.filter((c) => !isWild(c));
  if (naturals.length === 0) return true;

  const suit = naturals[0].suit;
  if (!naturals.every((c) => c.suit === suit)) return false;

  const ranks = new Set(naturals.map((c) => c.rank));
  return ranks.size === naturals.length;
}

function isPotentialMeld(cards: SimpleCard[]): boolean {
  return isPotentialSet(cards) || isPotentialRun(cards);
}

/**
 * Compute the correct insertion index for adding a card to an existing run.
 * Returns undefined if the meld is a set or if the card doesn't fit the run.
 */
function computeRunInsertIndex(
  existingCards: SimpleCard[],
  newCard: SimpleCard
): number | undefined {
  if (existingCards.length < 3) return undefined;

  const validation = validateMeld(existingCards);
  if (!validation.valid || validation.type !== "run") return undefined;

  // For runs, find where the new card should be inserted based on rank
  const naturals = existingCards.filter((c) => !isWild(c));
  if (naturals.length === 0) return undefined;

  const suit = naturals[0].suit;

  // If the new card is a wild, append at the end (wilds are flexible)
  if (isWild(newCard)) return existingCards.length;

  // If the new card doesn't match the suit, it's not valid for this run
  if (newCard.suit !== suit) return undefined;

  // A second ace goes at the end the first one isn't at.
  if (newCard.rank === "A" && naturals.some((c) => c.rank === "A")) {
    return existingCards[0].rank === "A" ? existingCards.length : 0;
  }

  const newRankNum = RANK_TO_NUM[newCard.rank] ?? 0;

  // Find all rank numbers in the run (including wilds as gaps)
  // We need to determine the range of the run
  const naturalRanks = naturals
    .map((c) => RANK_TO_NUM[c.rank] ?? 0)
    .sort((a, b) => a - b);
  const minRank = naturalRanks[0];
  const maxRank = naturalRanks[naturalRanks.length - 1];

  // Check if new card extends at the start
  if (newRankNum === minRank - 1 || (minRank > 1 && newRankNum < minRank)) {
    return 0;
  }

  // Check if new card extends at the end
  if (newRankNum === maxRank + 1 || newRankNum > maxRank) {
    return existingCards.length;
  }

  // Card fits somewhere in the middle (shouldn't happen with valid additions)
  return existingCards.length;
}

/**
 * Whether `team` may close: a player must have laid at least one pinnacola
 * and one poker first, and partners share their melds.
 */
function teamCanClose(
  cardsIn: (pileId: string) => SimpleCard[] | undefined,
  team: Team
): boolean {
  const melds = meldPileIdsForTeam(team)
    .map((id) => cardsIn(id) ?? [])
    .filter((cards) => cards.length >= 3)
    .map(validateMeld);
  return melds.some((m) => m.isPinnacola) && melds.some((m) => m.isPoker);
}

/** Cards a seat must keep after melding: two until its team may close. */
function cardsToKeep(state: ValidationState, team: Team): number {
  return teamCanClose((id) => state.piles[id]?.cards, team) ? 1 : 2;
}

/**
 * Generate all viable multi-card meld candidates from a hand.
 * Returns arrays of card IDs that form valid sets or runs.
 *
 * Rules:
 * - Set (Tris): 3 cards of same rank with different suits
 * - Run (Scala): 3+ consecutive cards of same suit
 * - Jokers can substitute for any card
 */
/**
 * Whether a joker swapped out of `fromMeldId` could be melded again at once,
 * as the mobile joker rule demands: added to another of the team's melds, or
 * melded with two cards of `handAfter` (the hand holding it), each time with
 * a card left over to discard.
 */
function jokerCanBeReused(
  state: ValidationState,
  team: Team,
  fromMeldId: string,
  joker: SimpleCard,
  handAfter: SimpleCard[]
): boolean {
  const others = handAfter.filter((card) => card.id !== joker.id);
  const keep = cardsToKeep(state, team);
  if (others.length >= keep) {
    for (const mid of meldPileIdsForTeam(team)) {
      if (mid === fromMeldId) continue;
      const cards = state.piles[mid]?.cards ?? [];
      if (cards.length >= 3 && validateMeld([...cards, joker]).valid) {
        return true;
      }
    }
  }
  if (others.length < 2 + keep) return false;
  return others.some((a, i) =>
    others.slice(i + 1).some((b) => validateMeld([a, b, joker]).valid)
  );
}

function generatePinnacolaMeldCandidates(hand: SimpleCard[]): number[][] {
  if (hand.length < 3) return [];

  const melds: number[][] = [];
  const wilds = hand.filter(isWild);
  const naturals = hand.filter((c) => !isWild(c));

  // SETS (Tris): 3 cards of same rank, different suits
  const byRank = new Map<string, SimpleCard[]>();
  for (const card of naturals) {
    if (!byRank.has(card.rank)) byRank.set(card.rank, []);
    byRank.get(card.rank)!.push(card);
  }

  for (const cards of byRank.values()) {
    // Pure natural sets (3 different suits)
    if (cards.length >= 3) {
      for (let i = 0; i < cards.length; i++) {
        for (let j = i + 1; j < cards.length; j++) {
          for (let k = j + 1; k < cards.length; k++) {
            const triple = [cards[i], cards[j], cards[k]];
            const suits = new Set(triple.map((c) => c.suit));
            if (suits.size === 3) {
              melds.push(triple.map((c) => c.id));
            }
          }
        }
      }
    }

    // Sets with 2 naturals + 1 wild (different suits)
    if (cards.length >= 2 && wilds.length >= 1) {
      for (let i = 0; i < cards.length; i++) {
        for (let j = i + 1; j < cards.length; j++) {
          if (cards[i].suit !== cards[j].suit) {
            melds.push([cards[i].id, cards[j].id, wilds[0].id]);
          }
        }
      }
    }
  }

  // RUNS (Scala): 3+ consecutive same suit
  const bySuit = new Map<string, SimpleCard[]>();
  for (const card of naturals) {
    if (!bySuit.has(card.suit)) bySuit.set(card.suit, []);
    bySuit.get(card.suit)!.push(card);
  }

  for (const suitCards of bySuit.values()) {
    // Sort by rank
    const sorted = suitCards
      .map((c) => ({ card: c, rankNum: RANK_TO_NUM[c.rank] ?? 0 }))
      .sort((a, b) => a.rankNum - b.rankNum);

    // Find all consecutive sequences of 3+ (pure naturals)
    let start = 0;
    while (start < sorted.length) {
      let end = start;
      while (
        end + 1 < sorted.length &&
        sorted[end + 1].rankNum === sorted[end].rankNum + 1
      ) {
        end++;
      }

      const runLength = end - start + 1;
      if (runLength >= 3) {
        // Generate all sub-runs of length 3 to runLength
        for (let len = 3; len <= runLength; len++) {
          for (let i = start; i <= end - len + 1; i++) {
            const runCards = sorted
              .slice(i, i + len)
              .map((item) => item.card.id);
            melds.push(runCards);
          }
        }
      }

      start = end + 1;
    }

    // Runs with wilds filling gaps (only minimal 3-card runs)
    if (wilds.length >= 1 && sorted.length >= 2) {
      for (let i = 0; i < sorted.length; i++) {
        for (let j = i + 1; j < sorted.length; j++) {
          const gap = sorted[j].rankNum - sorted[i].rankNum;
          // Gap of 2: one card missing between, fill with wild
          if (gap === 2) {
            melds.push([sorted[i].card.id, wilds[0].id, sorted[j].card.id]);
          }
          // Gap of 1: consecutive pair, add wild at start or end
          if (gap === 1) {
            const startRank = sorted[i].rankNum;
            const endRank = sorted[j].rankNum;
            // Wild at start (if rank allows, Ace is 1)
            if (startRank > 1) {
              melds.push([wilds[0].id, sorted[i].card.id, sorted[j].card.id]);
            }
            // Wild at end (if rank allows, King is 13)
            if (endRank < 13) {
              melds.push([sorted[i].card.id, sorted[j].card.id, wilds[0].id]);
            }
          }
        }
      }
    }
  }

  if (wilds.length >= 3) melds.push(wilds.slice(0, 3).map((c) => c.id));
  if (wilds.length === 4) melds.push(wilds.map((c) => c.id));

  return melds;
}

/** `closedBy` closes the hand without going out: it melded a pinnacolone. */
function calculateScores(
  projected: ProjectedPiles,
  closedBy: Team | null = null
): {
  scores: Record<Team, number>;
  hasCleanPinnacola: Record<Team, boolean>;
  pinnacoloneTeams: Team[];
} {
  const scores: Record<Team, number> = { A: 0, B: 0 };
  const hasCleanPinnacola: Record<Team, boolean> = { A: false, B: false };
  const pinnacoloneTeams: Team[] = [];

  for (const team of ["A", "B"] as const) {
    // Subtract hand values for both team members
    const teamPlayers = PLAYERS.filter((p) => teamFor(p) === team);
    for (const pid of teamPlayers) {
      const hand = projected[`${pid}-hand`]?.cards ?? [];
      scores[team] -= hand.reduce((sum, c) => sum + getCardPoints(c), 0);
    }

    // Collect meld validation results
    const teamMelds = meldPileIdsForTeam(team)
      .map((id) => projected[id]?.cards)
      .filter((cards): cards is SimpleCard[] => !!cards && cards.length > 0);

    const meldResults = teamMelds.map(validateMeld);

    // Check for Pinnacolone
    if (meldResults.some((v) => v.isPinnacolone)) {
      pinnacoloneTeams.push(team);
    }

    // Check for clean Pinnacola (7+ run)
    hasCleanPinnacola[team] = meldResults.some((v) => v.isPinnacola);

    // Calculate meld card points and bonuses
    let meldCardPoints = 0;
    let meldBonusPoints = 0;
    for (const v of meldResults) {
      if (v.valid) {
        meldCardPoints += v.cardPoints ?? 0;
        meldBonusPoints += v.bonusPoints ?? 0;
      }
    }

    // Apply multipliers
    const multiplier = hasCleanPinnacola[team] ? 2 : 1;
    scores[team] += meldCardPoints * multiplier + meldBonusPoints;

    // Check for going out bonus
    const anyHandEmpty = teamPlayers.some(
      (pid) => (projected[`${pid}-hand`]?.cards?.length ?? 0) === 0
    );
    if (anyHandEmpty || closedBy === team) {
      scores[team] += 100;
    }
  }

  return { scores, hasCleanPinnacola, pinnacoloneTeams };
}

/**
 * Whether taking the discard pile down to `deepestCard` leaves a meld of that
 * card the seat can make at once, as the move list offers it (onto a meld of
 * three or more, or a new meld from the candidate generator in a free slot),
 * with a card left in hand to discard. A pickup without one would leave the
 * seat in must-meld-deepest with no move.
 */
function canMeldDeepestAfterPickup(
  state: ValidationState,
  playerId: string,
  deepestCard: SimpleCard,
  pickedCards: SimpleCard[]
): boolean {
  const myTeam = teamFor(playerId);
  const handCards = state.piles[`${playerId}-hand`]?.cards ?? [];
  const availableCards = [...handCards, ...pickedCards];
  const keep = cardsToKeep(state, myTeam);

  // Can add to existing team meld
  for (const mid of availableCards.length >= 1 + keep
    ? meldPileIdsForTeam(myTeam)
    : []) {
    const existing = state.piles[mid]?.cards ?? [];
    if (existing.length >= 3 && validateMeld([...existing, deepestCard]).valid)
      return true;

    // Allow joker replacement with a natural card
    const joker = existing.find((c) => c.rank === "JOKER");
    if (joker && !isWild(deepestCard)) {
      const withoutJoker = existing.filter((c) => c.id !== joker.id);
      const withNatural = [...withoutJoker, deepestCard];
      const handAfter = [
        ...availableCards.filter((c) => c.id !== deepestCard.id),
        joker,
      ];
      if (
        validateMeld(withNatural).valid &&
        jokerCanBeReused(state, myTeam, mid, joker, handAfter)
      ) {
        return true;
      }
    }
  }

  // Can form a new meld in a free meld slot
  const hasFreeSlot = meldPileIdsForTeam(myTeam).some(
    (mid) => (state.piles[mid]?.size ?? 0) === 0
  );
  if (!hasFreeSlot) return false;
  return generatePinnacolaMeldCandidates(availableCards).some((cardIds) => {
    if (!cardIds.includes(deepestCard.id)) return false;
    if (availableCards.length - cardIds.length < keep) return false;
    const cards = cardIds.map((id) => availableCards.find((c) => c.id === id)!);
    return validateMeld(cards).valid;
  });
}

function teamHasPinnacolone(projected: ProjectedPiles, team: Team): boolean {
  const teamMelds = meldPileIdsForTeam(team)
    .map((id) => projected[id]?.cards)
    .filter((cards): cards is SimpleCard[] => !!cards && cards.length > 0);

  return teamMelds.some((cards) => validateMeld(cards).isPinnacolone);
}

function canTakeAnyDiscardPickup(
  state: ValidationState,
  playerId: string
): boolean {
  const discardCards = state.piles["discard"]?.cards ?? [];
  for (let i = 0; i < discardCards.length; i++) {
    const deepest = discardCards[i];
    const picked = discardCards.slice(i);
    if (canMeldDeepestAfterPickup(state, playerId, deepest, picked)) {
      return true;
    }
  }
  return false;
}

function recomputeDerived(
  _state: ValidationState,
  rulesState: PinnacolaRulesState,
  engineEvents: EngineEvent[]
): void {
  engineEvents.push({ type: "set-rules-state", rulesState: { ...rulesState } });
}

function scoreboardEvent(teamScores: Record<Team, number>): EngineEvent {
  const cells: ScoreboardCell[] = [
    { row: 0, col: 0, text: phrase("Team"), role: "header" },
    { row: 0, col: 1, text: phrase("Score"), role: "header" },
    { row: 1, col: 0, text: teamLabel("A"), role: "body" },
    { row: 1, col: 1, text: String(teamScores.A), role: "body" },
    { row: 2, col: 0, text: teamLabel("B"), role: "body" },
    { row: 2, col: 1, text: String(teamScores.B), role: "body" },
  ];
  return {
    type: "set-scoreboards",
    scoreboards: [
      {
        id: "pinnacola-score",
        title: phrase("Score"),
        rows: 3,
        cols: 2,
        cells,
      },
    ],
  };
}

/**
 * Closes the hand when the meld just made gives the seat's team a
 * pinnacolone: the hand is scored, and the team wins the match whatever the
 * totals. False, with nothing pushed, when there is none.
 */
function closeOnPinnacolone(
  state: ValidationState,
  nextRS: PinnacolaRulesState,
  engineEvents: EngineEvent[],
  playerId: string
): boolean {
  const team = teamFor(playerId);
  const projected = projectPilesAfterEvents(state, engineEvents);
  if (!teamHasPinnacolone(projected, team)) return false;

  const { scores } = calculateScores(projected, team);
  nextRS.teamScores = {
    A: nextRS.teamScores.A + scores.A,
    B: nextRS.teamScores.B + scores.B,
  };
  nextRS.phase = "ended";
  nextRS.mandatoryMeldCardId = null;
  engineEvents.push({
    type: "announce",
    text: phrase("Pinnacolone! {team} wins the match.", {
      team: teamLabel(team),
    }),
    anchor: { type: "screen" },
  });
  engineEvents.push({ type: "set-current-player", player: null });
  engineEvents.push({
    type: "set-winner",
    winner: `Team ${team}`,
    outcome: { kind: "won", winners: teamSeats(team) },
  });
  engineEvents.push(scoreboardEvent(nextRS.teamScores));
  return true;
}

export const pinnacolaRules: GameRuleModule = {
  evaluateForSeat(state, seat) {
    const { phase, hasDealt, teamScores } = getPinnacolaRulesState(
      state.rulesState,
      Array.from(PLAYERS)
    );
    const worth: Record<Team, number> = { ...teamScores };
    // Between deals the last hand is already in teamScores.
    if (phase === "playing" && hasDealt) {
      // The hand as calculateScores would count it if it ended now.
      const projected: ProjectedPiles = {};
      for (const team of ["A", "B"] as const) {
        for (const pileId of meldPileIdsForTeam(team)) {
          const cards = cardsOf(state, pileId);
          projected[pileId] = { size: cards.length, cards };
        }
      }
      for (const pid of PLAYERS) {
        const cards = cardsOf(state, `${pid}-hand`);
        projected[`${pid}-hand`] = { size: cards.length, cards };
      }
      const { scores } = calculateScores(projected);
      worth.A += scores.A;
      worth.B += scores.B;
    }
    const mine = teamFor(seat);
    return standingFromLead(worth[mine] - worth[mine === "A" ? "B" : "A"], 300);
  },

  deriveSeatStatusForView(gameState) {
    const { teamScores } = getPinnacolaRulesState(
      gameState.rulesState,
      Array.from(PLAYERS)
    );
    return seatNotes(PLAYERS, (seatId) => points(teamScores[teamFor(seatId)]));
  },

  /** Whole melds only, so a bot never builds one card at a time. */
  listLegalIntentsForPlayer(
    state: ValidationState,
    playerId: string
  ): ClientIntent[] {
    return listPinnacolaIntents(this, state, playerId, "bot");
  },

  /** Card-by-card melding and taking back this turn's cards, for people. */
  listLegalIntentsForView(
    state: ValidationState,
    playerId: string
  ): ClientIntent[] {
    return listPinnacolaIntents(this, state, playerId, "person");
  },

  validate(state: ValidationState, intent: ClientIntent): ValidationResult {
    return validatePinnacola(state, intent);
  },
};

function listPinnacolaIntents(
  module: GameRuleModule,
  state: ValidationState,
  playerId: string,
  forSeat: "bot" | "person"
): ClientIntent[] {
  const rs = getPinnacolaRulesState(state.rulesState, Array.from(PLAYERS));
  const intents: ClientIntent[] = [];

  if (rs.phase === "dealing") {
    if (!rs.hasDealt)
      intents.push({
        type: "action",
        gameId: state.gameId,
        playerId,
        action: "start-game",
      });
    return intents;
  }

  if (rs.phase !== "playing" || rs.turnPlayerId !== playerId) return [];

  const hand = state.piles[`${playerId}-hand`]?.cards ?? [];
  const myTeam = teamFor(playerId);
  const myMeldPiles = meldPileIdsForTeam(myTeam);

  if (rs.turnPhase === "must-draw") {
    // Draw from deck
    const deck = state.piles["deck"];
    if (deck?.size && deck.topCard)
      intents.push({
        type: "move",
        gameId: state.gameId,
        playerId,
        fromPileId: "deck",
        toPileId: `${playerId}-hand`,
        cardId: deck.topCard.id,
      });

    // Take from discard (can pick any depth if we can meld the deepest)
    const disc = state.piles["discard"];
    if (disc?.size && disc.cards) {
      for (let i = 0; i < disc.cards.length; i++) {
        const deepest = disc.cards[i];
        const pickedCards = disc.cards.slice(i);
        const canMeld = canMeldDeepestAfterPickup(
          state,
          playerId,
          deepest,
          pickedCards
        );

        if (canMeld) {
          intents.push({
            type: "move",
            gameId: state.gameId,
            playerId,
            fromPileId: "discard",
            toPileId: `${playerId}-hand`,
            cardId: deepest.id,
          });
        }
      }
    }

    const deckEmpty = (state.piles["deck"]?.size ?? 0) === 0;
    if (deckEmpty && !canTakeAnyDiscardPickup(state, playerId)) {
      intents.push({
        type: "action",
        gameId: state.gameId,
        playerId,
        action: "end-hand-blocked",
      });
    }
  } else if (
    rs.turnPhase === "play-or-discard" ||
    rs.turnPhase === "must-meld-deepest" ||
    rs.turnPhase === "must-reuse-joker"
  ) {
    // For AI candidate generation, only require valid melds (not order)
    // Order is a UI concern - human players can reorder, AI just needs valid melds
    const canDiscard = myMeldPiles.every((mid) => {
      const pile = state.piles[mid];
      if (!pile || pile.size === 0) return true;
      if (pile.size < 3) return false;
      if (!pile.cards) return true;
      return validateMeld(pile.cards).valid;
    });

    if (forSeat === "bot") {
      // AI PLAYERS: Use multi-card meld candidates only
      // Track cards covered by multi-card meld candidates to avoid redundant single-card options
      const cardsCoveredByMultiMeld = new Set<number>();

      // Generate multi-card meld candidates from full hand
      // For must-meld-deepest or must-reuse-joker, filter to candidates that include mandatory card
      const mustIncludeCardId =
        rs.turnPhase === "must-meld-deepest" ||
        rs.turnPhase === "must-reuse-joker"
          ? rs.mandatoryMeldCardId
          : undefined;

      const allMeldCandidates = generatePinnacolaMeldCandidates(hand);
      const meldCandidates = mustIncludeCardId
        ? allMeldCandidates.filter((cardIds) =>
            cardIds.includes(mustIncludeCardId)
          )
        : allMeldCandidates;
      for (const cardIds of meldCandidates) {
        // Find first empty meld pile for this candidate
        for (const mid of myMeldPiles) {
          const existingSize = state.piles[mid]?.size ?? 0;
          if (existingSize === 0) {
            // Validate the meld
            const meldCards = cardIds
              .map((id) => hand.find((c) => c.id === id))
              .filter((c): c is SimpleCard => !!c);
            if (
              meldCards.length === cardIds.length &&
              validateMeld(meldCards).valid
            ) {
              intents.push({
                type: "move",
                gameId: state.gameId,
                playerId,
                fromPileId: `${playerId}-hand`,
                toPileId: mid,
                cardIds,
              });
              // Track these cards as covered
              for (const id of cardIds) {
                cardsCoveredByMultiMeld.add(id);
              }
            }
            break; // Only add to first empty pile
          }
        }
      }

      // Single-card additions to existing valid melds (3+ cards)
      // For must-meld-deepest or must-reuse-joker, only consider the mandatory card
      const singleCardCandidates = mustIncludeCardId
        ? hand.filter((c) => c.id === mustIncludeCardId)
        : hand;

      for (const c of singleCardCandidates) {
        // Skip cards already covered by multi-card melds (unless mandatory)
        if (cardsCoveredByMultiMeld.has(c.id) && !mustIncludeCardId) {
          continue;
        }

        for (const mid of myMeldPiles) {
          const targetPile = state.piles[mid];
          const cards = targetPile?.cards ?? [];

          // Joker replacement: natural card replaces a joker in an existing meld
          const joker = cards.find((pc) => pc.rank === "JOKER");
          if (joker && !isWild(c)) {
            const withoutJoker = cards.filter((pc) => pc.id !== joker.id);
            const withNatural = [...withoutJoker, c];
            const handAfter = [...hand.filter((h) => h.id !== c.id), joker];
            if (
              validateMeld(withNatural).valid &&
              jokerCanBeReused(state, myTeam, mid, joker, handAfter)
            ) {
              intents.push({
                type: "move",
                gameId: state.gameId,
                playerId,
                fromPileId: `${playerId}-hand`,
                toPileId: mid,
                cardId: c.id,
              });
              continue;
            }
          }

          // Only allow single-card additions to existing melds with 3+ cards
          if (cards.length < 3) continue;

          const newCards = [...cards, c];
          if (validateMeld(newCards).valid) {
            intents.push({
              type: "move",
              gameId: state.gameId,
              playerId,
              fromPileId: `${playerId}-hand`,
              toPileId: mid,
              cardId: c.id,
            });
          }
        }
      }
    } else {
      // HUMAN PLAYERS: Single-card moves to any meld pile
      for (const c of hand) {
        for (const mid of myMeldPiles) {
          intents.push({
            type: "move",
            gameId: state.gameId,
            playerId,
            fromPileId: `${playerId}-hand`,
            toPileId: mid,
            cardId: c.id,
          });
        }
      }

      // HUMAN PLAYERS: Unmeld moves (meld pile → hand)
      // Can take back cards played THIS turn (to fix mistakes)
      // Cannot take back cards from previous turns (committed)
      for (const mid of myMeldPiles) {
        const meldCards = state.piles[mid]?.cards ?? [];
        for (const c of meldCards) {
          // Can only unmeld cards played THIS turn
          if (!rs.cardsPlayedToMeldsThisTurn.includes(c.id)) continue;
          if (c.id === rs.mandatoryMeldCardId) continue;
          intents.push({
            type: "move",
            gameId: state.gameId,
            playerId,
            fromPileId: mid,
            toPileId: `${playerId}-hand`,
            cardId: c.id,
          });
        }
      }

      // HUMAN PLAYERS: Move cards between melds (meld → meld)
      // Can move cards played THIS turn to reorganize melds
      for (const fromMid of myMeldPiles) {
        const meldCards = state.piles[fromMid]?.cards ?? [];
        for (const c of meldCards) {
          // Can only move cards played THIS turn
          if (!rs.cardsPlayedToMeldsThisTurn.includes(c.id)) continue;
          // Offer moves to other meld piles
          for (const toMid of myMeldPiles) {
            if (toMid === fromMid) continue;
            intents.push({
              type: "move",
              gameId: state.gameId,
              playerId,
              fromPileId: fromMid,
              toPileId: toMid,
              cardId: c.id,
            });
          }
        }
      }
    }

    // Swapping a joker out of an opponents' meld
    if (rs.turnPhase === "play-or-discard") {
      const otherTeam: Team = myTeam === "A" ? "B" : "A";
      for (const mid of meldPileIdsForTeam(otherTeam)) {
        const cards = state.piles[mid]?.cards ?? [];
        if (!cards.some((c) => c.rank === "JOKER")) continue;
        for (const c of hand) {
          if (isWild(c)) continue;
          intents.push({
            type: "move",
            gameId: state.gameId,
            playerId,
            fromPileId: `${playerId}-hand`,
            toPileId: mid,
            cardId: c.id,
          });
        }
      }
    }

    // Discard (only in play-or-discard phase, and only with valid melds)
    if (rs.turnPhase === "play-or-discard" && canDiscard) {
      for (const c of hand) {
        intents.push({
          type: "move",
          gameId: state.gameId,
          playerId,
          fromPileId: `${playerId}-hand`,
          toPileId: "discard",
          cardId: c.id,
        });
      }
    }

    // NOTE: AI is NOT offered unmeld or reorder moves.
    // Human players can still do these via the UI (validate() allows them).
  }

  return intents.filter((intent) => module.validate(state, intent).valid);
}

function validatePinnacola(
  state: ValidationState,
  intent: ClientIntent
): ValidationResult {
  const rs = getPinnacolaRulesState(state.rulesState, Array.from(PLAYERS));
  const nextRS = { ...rs };
  const engineEvents: EngineEvent[] = [];

  if (!rs.hasDealt) {
    if (intent.type === "action" && intent.action === "start-game") {
      const nextDeal = rs.dealNumber + 1;

      engineEvents.push(...gatherAllCards(state));

      // Shuffle all cards
      const shuffled = shuffleAllCards(state, nextDeal, "PINNA");

      const { events: dealEvents, nextIndex } = distributeRoundRobin(
        shuffled,
        PLAYERS.map((p) => `${p}-hand`),
        13
      );
      engineEvents.push(...dealEvents);

      // Flip one card to discard
      engineEvents.push({
        type: "move-cards",
        fromPileId: "deck",
        toPileId: "discard",
        cardIds: [shuffled[nextIndex]],
      });

      // Reset hand visibilities after dealing to preserve deal animation
      for (const player of PLAYERS) {
        engineEvents.push({
          type: "set-pile-visibility",
          pileId: `${player}-hand`,
          visibility: "owner",
        });
      }

      // Set discard pile to horizontal layout and enable reordering on meld piles
      const pileProperties: Record<
        string,
        {
          layout?: "complete" | "horizontal" | "vertical" | "spread";
          allowReorder?: boolean;
        }
      > = {
        discard: { layout: "horizontal" },
      };

      // Enable reordering for all team meld piles
      for (const team of ["A", "B"] as const) {
        for (let i = 0; i < 12; i++) {
          pileProperties[`${team}-meld-${i}`] = { allowReorder: true };
        }
      }

      engineEvents.push({
        type: "set-pile-properties",
        properties: pileProperties,
      });

      nextRS.hasDealt = true;
      nextRS.dealNumber = nextDeal;
      nextRS.phase = "playing";
      nextRS.turnPlayerId = TURN_ORDER[nextDeal % TURN_ORDER.length];
      nextRS.turnPhase = "must-draw";
      nextRS.playersWhoDiscarded = [];

      engineEvents.push({
        type: "set-current-player",
        player: nextRS.turnPlayerId,
      });
      recomputeDerived(state, nextRS, engineEvents);
      return { valid: true, engineEvents };
    }
    return {
      valid: false,
      reason: phrase("The game hasn't started yet."),
      engineEvents: [],
    };
  }

  if (intent.playerId !== rs.turnPlayerId)
    return {
      valid: false,
      reason: phrase("It's not your turn yet."),
      engineEvents: [],
    };

  if (rs.turnPhase === "must-draw") {
    if (intent.type === "action" && intent.action === "end-hand-blocked") {
      const deckEmpty = (state.piles["deck"]?.size ?? 0) === 0;
      if (!deckEmpty) {
        return {
          valid: false,
          reason: phrase("The stock is not empty."),
          engineEvents: [],
        };
      }
      if (canTakeAnyDiscardPickup(state, intent.playerId)) {
        return {
          valid: false,
          reason: phrase(
            "You must take from the discard pile if a legal pickup exists."
          ),
          engineEvents: [],
        };
      }

      const projected = projectPilesAfterEvents(state, engineEvents);
      const { scores } = calculateScores(projected);
      nextRS.teamScores.A += scores.A;
      nextRS.teamScores.B += scores.B;

      const matchEnd = matchEndEvent(nextRS.teamScores);
      if (matchEnd) {
        nextRS.phase = "ended";
        engineEvents.push(matchEnd);
      } else {
        nextRS.hasDealt = false;
        nextRS.phase = "dealing";
      }

      engineEvents.push({
        type: "announce",
        text: phrase("Hand ended: stock empty and no legal discard pickup."),
        anchor: { type: "screen" },
      });
      engineEvents.push({ type: "set-current-player", player: null });
      engineEvents.push(scoreboardEvent(nextRS.teamScores));
      recomputeDerived(state, nextRS, engineEvents);
      return { valid: true, engineEvents };
    }

    if (
      intent.type === "move" &&
      intent.toPileId === `${intent.playerId}-hand`
    ) {
      const cardId = intent.cardId!;

      if (intent.fromPileId === "deck") {
        engineEvents.push({
          type: "move-cards",
          fromPileId: "deck",
          toPileId: `${intent.playerId}-hand`,
          cardIds: [cardId],
        });
        nextRS.turnPhase = "play-or-discard";
        nextRS.cardsPlayedToMeldsThisTurn = [];
        recomputeDerived(state, nextRS, engineEvents);
        return { valid: true, engineEvents };
      } else if (intent.fromPileId === "discard") {
        const disc = state.piles["discard"];
        const cards = disc.cards!;
        const deepestIndex = cards.findIndex((c) => c.id === cardId);
        if (deepestIndex === -1)
          return {
            valid: false,
            reason: phrase("That card is not in the discard pile."),
            engineEvents: [],
          };

        // Take deepest and all cards after it
        const toTake = cards.slice(deepestIndex);
        const deepestCard = cards[deepestIndex];
        if (
          !canMeldDeepestAfterPickup(
            state,
            intent.playerId,
            deepestCard,
            toTake
          )
        ) {
          return {
            valid: false,
            reason: phrase(
              "You can only take from the discard pile if the deepest card can be melded immediately."
            ),
            engineEvents: [],
          };
        }
        engineEvents.push({
          type: "move-cards",
          fromPileId: "discard",
          toPileId: `${intent.playerId}-hand`,
          cardIds: toTake.map((c) => c.id) as [number, ...number[]],
        });
        nextRS.turnPhase = "must-meld-deepest";
        nextRS.mandatoryMeldCardId = cardId;
        nextRS.cardsPlayedToMeldsThisTurn = [];
        recomputeDerived(state, nextRS, engineEvents);
        return { valid: true, engineEvents };
      } else {
        return {
          valid: false,
          reason: phrase("Draw from the deck or take from the discard pile."),
          engineEvents: [],
        };
      }
    }
  }

  if (
    rs.turnPhase === "play-or-discard" ||
    rs.turnPhase === "must-meld-deepest" ||
    rs.turnPhase === "must-reuse-joker"
  ) {
    if (intent.type === "move") {
      const myTeam = teamFor(intent.playerId);
      const isToOwnMeld = intent.toPileId.startsWith(`${myTeam}-meld-`);
      const otherTeam: Team = myTeam === "A" ? "B" : "A";

      // Jokers may be swapped out of the opponents' melds as well.
      if (
        intent.toPileId.startsWith(`${otherTeam}-meld-`) &&
        intent.fromPileId === `${intent.playerId}-hand` &&
        intent.cardId !== undefined
      ) {
        const handCards = state.piles[intent.fromPileId]?.cards ?? [];
        const movingCard = handCards.find((c) => c.id === intent.cardId);
        const existing = state.piles[intent.toPileId]?.cards ?? [];
        const joker = existing.find((c) => c.rank === "JOKER");
        const swaps =
          rs.turnPhase === "play-or-discard" &&
          !!movingCard &&
          !!joker &&
          !isWild(movingCard) &&
          validateMeld([
            ...existing.filter((c) => c.id !== joker.id),
            movingCard,
          ]).valid &&
          jokerCanBeReused(state, myTeam, intent.toPileId, joker, [
            ...handCards.filter((c) => c.id !== movingCard.id),
            joker,
          ]);
        if (!swaps) {
          return {
            valid: false,
            reason: phrase(
              "On the other team's melds you may only swap out a joker you can meld again."
            ),
            engineEvents: [],
          };
        }
        engineEvents.push(
          {
            type: "move-cards",
            fromPileId: intent.fromPileId,
            toPileId: intent.toPileId,
            cardIds: [movingCard.id],
          },
          {
            type: "move-cards",
            fromPileId: intent.toPileId,
            toPileId: intent.fromPileId,
            cardIds: [joker.id],
          }
        );
        nextRS.turnPhase = "must-reuse-joker";
        nextRS.mandatoryMeldCardId = joker.id;
        recomputeDerived(state, nextRS, engineEvents);
        return { valid: true, engineEvents };
      }

      if (isToOwnMeld) {
        // Allow reordering within the same meld
        const isReordering = intent.fromPileId === intent.toPileId;
        const isFromOwnMeld = intent.fromPileId.startsWith(`${myTeam}-meld-`);

        // Allow moving from hand, reordering within same meld, or meld-to-meld
        if (
          !isReordering &&
          !isFromOwnMeld &&
          intent.fromPileId !== `${intent.playerId}-hand`
        ) {
          return {
            valid: false,
            reason: phrase("You can only meld cards from your hand."),
            engineEvents: [],
          };
        }

        // Meld-to-meld: only cards played this turn
        if (isFromOwnMeld && !isReordering) {
          if (!rs.cardsPlayedToMeldsThisTurn.includes(intent.cardId!)) {
            return {
              valid: false,
              reason: phrase(
                "You can only move cards you added this turn between melds."
              ),
              engineEvents: [],
            };
          }
        }

        // If reordering, just update the card position
        if (isReordering) {
          // Allow repositioning cards within the same meld, for jokers
          const targetIndex =
            "targetIndex" in intent ? intent.targetIndex : undefined;
          if (typeof targetIndex !== "number") {
            return {
              valid: false,
              reason: phrase("Reordering needs a target position."),
              engineEvents: [],
            };
          }
          engineEvents.push({
            type: "move-cards",
            fromPileId: intent.fromPileId,
            toPileId: intent.toPileId,
            cardIds: [intent.cardId!],
            targetIndex,
          });
          recomputeDerived(state, nextRS, engineEvents);
          return { valid: true, engineEvents };
        }

        // Handle both single-card and multi-card intents
        const intentCardIds =
          intent.cardId !== undefined ? [intent.cardId] : intent.cardIds!;
        if (intent.fromPileId === `${intent.playerId}-hand`) {
          const handCards = state.piles[`${intent.playerId}-hand`]?.cards ?? [];
          // A pinnacolone closes the hand, so it needs no card left to discard.
          const closes = validateMeld([
            ...(state.piles[intent.toPileId]?.cards ?? []),
            ...handCards.filter((c) => intentCardIds.includes(c.id)),
          ]).isPinnacolone;
          const left = handCards.length - intentCardIds.length;
          if (left <= 0 && !closes) {
            return {
              valid: false,
              reason: phrase(
                "Keep at least one card in hand so you can end your turn by discarding."
              ),
              engineEvents: [],
            };
          }
          const target = intent.toPileId;
          const melded = [
            ...(state.piles[target]?.cards ?? []),
            ...handCards.filter((c) => intentCardIds.includes(c.id)),
          ];
          if (
            left === 1 &&
            !teamCanClose(
              (id) => (id === target ? melded : state.piles[id]?.cards),
              myTeam
            )
          ) {
            return {
              valid: false,
              reason: phrase(
                "Keep two cards in hand until your team has a pinnacola and a poker: you can't close yet."
              ),
              engineEvents: [],
            };
          }
        }

        // For mandatory meld, check if the mandatory card is included
        if (rs.mandatoryMeldCardId && rs.turnPhase !== "play-or-discard") {
          if (!intentCardIds.includes(rs.mandatoryMeldCardId)) {
            const mc = state.allCards[rs.mandatoryMeldCardId];
            return {
              valid: false,
              reason: phrase("You must meld {card} first.", {
                card: formatCard(mc.rank, mc.suit),
              }),
              engineEvents: [],
            };
          }
        }

        const targetPile = state.piles[intent.toPileId];
        const existingCards = targetPile?.cards ?? [];
        const fromPile = state.piles[intent.fromPileId];
        const movingCards = intentCardIds
          .map((id) => fromPile?.cards?.find((c) => c.id === id))
          .filter((c): c is SimpleCard => !!c);

        if (movingCards.length !== intentCardIds.length) {
          return {
            valid: false,
            reason: phrase("Some of those cards are not in that pile."),
            engineEvents: [],
          };
        }

        // Multi-card meld to empty pile
        if (intentCardIds.length >= 3 && existingCards.length === 0) {
          if (!validateMeld(movingCards).valid) {
            const issue = describeMeldIssue(movingCards, {
              skipOrderCheck: true,
            });
            return {
              valid: false,
              reason: issue ?? phrase("That isn't a valid meld."),
              engineEvents: [],
            };
          }
          engineEvents.push({
            type: "move-cards",
            fromPileId: intent.fromPileId,
            toPileId: intent.toPileId,
            cardIds: intentCardIds as [number, ...number[]],
          });
          nextRS.cardsPlayedToMeldsThisTurn = [
            ...nextRS.cardsPlayedToMeldsThisTurn,
            ...intentCardIds,
          ];
          if (
            closeOnPinnacolone(state, nextRS, engineEvents, intent.playerId)
          ) {
            recomputeDerived(state, nextRS, engineEvents);
            return { valid: true, engineEvents };
          }
          if (
            rs.turnPhase === "must-meld-deepest" ||
            rs.turnPhase === "must-reuse-joker"
          ) {
            nextRS.turnPhase = "play-or-discard";
          }
          recomputeDerived(state, nextRS, engineEvents);
          return { valid: true, engineEvents };
        }

        // Single-card path (original logic)
        const movingCard = movingCards[0];

        // Check joker replacement
        const joker = existingCards.find((c) => c.rank === "JOKER");
        if (joker && !isWild(movingCard)) {
          const withoutJoker = existingCards.filter((c) => c.id !== joker.id);
          const withNatural = [...withoutJoker, movingCard];
          const v = validateMeld(withNatural);
          const handAfter = [
            ...(state.piles[`${intent.playerId}-hand`]?.cards ?? []).filter(
              (c) => c.id !== movingCard.id
            ),
            joker,
          ];
          if (
            v.valid &&
            jokerCanBeReused(state, myTeam, intent.toPileId, joker, handAfter)
          ) {
            engineEvents.push({
              type: "move-cards",
              fromPileId: intent.fromPileId,
              toPileId: intent.toPileId,
              cardIds: [intent.cardId!],
            });
            engineEvents.push({
              type: "move-cards",
              fromPileId: intent.toPileId,
              toPileId: `${intent.playerId}-hand`,
              cardIds: [joker.id],
            });
            nextRS.turnPhase = "must-reuse-joker";
            nextRS.mandatoryMeldCardId = joker.id;
            nextRS.cardsPlayedToMeldsThisTurn = [
              ...nextRS.cardsPlayedToMeldsThisTurn,
              intent.cardId!,
            ];
            recomputeDerived(state, nextRS, engineEvents);
            return { valid: true, engineEvents };
          }
        }

        // Regular meld
        const newCards = [...existingCards, movingCard];
        if (
          newCards.length >= 3
            ? !validateMeld(newCards).valid
            : !isPotentialMeld(newCards)
        ) {
          const cardLabel = formatCard(movingCard.rank, movingCard.suit);
          const targetLabel = formatMeldLabel(intent.toPileId);
          const issue =
            newCards.length >= 3
              ? describeMeldIssue(newCards, { skipOrderCheck: true })
              : null;
          const reason = issue
            ? phrase("{card} doesn't fit {meld}: {issue}", {
                card: cardLabel,
                meld: targetLabel,
                issue,
              })
            : phrase("{card} doesn't fit {meld}.", {
                card: cardLabel,
                meld: targetLabel,
              });
          return { valid: false, reason, engineEvents: [] };
        }

        // For runs, compute the correct insertion position to maintain order
        const insertIndex = computeRunInsertIndex(existingCards, movingCard);

        engineEvents.push({
          type: "move-cards",
          fromPileId: intent.fromPileId,
          toPileId: intent.toPileId,
          cardIds: [intent.cardId!],
          ...(insertIndex !== undefined ? { targetIndex: insertIndex } : {}),
        });
        if (!nextRS.cardsPlayedToMeldsThisTurn.includes(intent.cardId!)) {
          nextRS.cardsPlayedToMeldsThisTurn = [
            ...nextRS.cardsPlayedToMeldsThisTurn,
            intent.cardId!,
          ];
        }
        if (closeOnPinnacolone(state, nextRS, engineEvents, intent.playerId)) {
          recomputeDerived(state, nextRS, engineEvents);
          return { valid: true, engineEvents };
        }
        if (
          rs.turnPhase === "must-meld-deepest" ||
          rs.turnPhase === "must-reuse-joker"
        ) {
          nextRS.turnPhase = "play-or-discard";
        }
        recomputeDerived(state, nextRS, engineEvents);
        return { valid: true, engineEvents };
      }

      if (intent.toPileId === "discard") {
        if (intent.fromPileId !== `${intent.playerId}-hand`) {
          return {
            valid: false,
            reason: phrase("Discard a card from your hand."),
            engineEvents: [],
          };
        }
        if (rs.turnPhase !== "play-or-discard") {
          return {
            valid: false,
            reason: phrase("Complete the mandatory meld first."),
            engineEvents: [],
          };
        }

        // Validate all team melds
        const myTeam = teamFor(intent.playerId);
        const myMeldPiles = meldPileIdsForTeam(myTeam);
        for (const mid of myMeldPiles) {
          const p = state.piles[mid];
          if (p?.size > 0 && p.size < 3) {
            return {
              valid: false,
              reason: phrase(
                "{meld} must have at least 3 cards before discarding.",
                { meld: formatMeldLabel(mid) }
              ),
              engineEvents: [],
            };
          }
          if (p?.size >= 3 && p.cards) {
            // Skip order check - AI auto-orders cards, humans can manually reorder
            const issue = describeMeldIssue(p.cards, {
              skipOrderCheck: true,
            });
            if (issue) {
              return {
                valid: false,
                reason: phrase("{meld}: {issue}", {
                  meld: formatMeldLabel(mid),
                  issue,
                }),
                engineEvents: [],
              };
            }
          }
        }

        engineEvents.push({
          type: "move-cards",
          fromPileId: intent.fromPileId,
          toPileId: "discard",
          cardIds: [intent.cardId!],
        });
        nextRS.mandatoryMeldCardId = null;

        const projected = projectPilesAfterEvents(state, engineEvents);
        const hand = projected[`${intent.playerId}-hand`];
        const wentOut = hand.size === 0;
        if (wentOut && !teamCanClose((id) => projected[id]?.cards, myTeam)) {
          return {
            valid: false,
            reason: phrase(
              "To close, your team needs a pinnacola and a poker on the table."
            ),
            engineEvents: [],
          };
        }

        if (wentOut) {
          engineEvents.push({
            type: "announce",
            text: phrase("{player} goes out!", {
              player: seatRef(intent.playerId),
            }),
            anchor: { type: "pile", pileId: "discard" },
          });

          const { scores } = calculateScores(projected);

          // Update scores
          nextRS.teamScores.A += scores.A;
          nextRS.teamScores.B += scores.B;

          const matchEnd = matchEndEvent(nextRS.teamScores);
          if (matchEnd) {
            nextRS.phase = "ended";
            engineEvents.push(matchEnd);
          } else {
            nextRS.hasDealt = false;
            nextRS.phase = "dealing";
          }
        } else {
          nextRS.turnPlayerId = getOtherPlayer(intent.playerId);
          nextRS.turnPhase = "must-draw";
          if (!nextRS.playersWhoDiscarded.includes(intent.playerId)) {
            nextRS.playersWhoDiscarded = [
              ...nextRS.playersWhoDiscarded,
              intent.playerId,
            ];
          }
          engineEvents.push({
            type: "set-current-player",
            player: nextRS.turnPlayerId,
          });
        }

        engineEvents.push(scoreboardEvent(nextRS.teamScores));
        recomputeDerived(state, nextRS, engineEvents);
        return { valid: true, engineEvents };
      }

      // Unmeld
      if (
        intent.toPileId === `${intent.playerId}-hand` &&
        intent.fromPileId.startsWith(`${teamFor(intent.playerId)}-meld-`)
      ) {
        if (!rs.cardsPlayedToMeldsThisTurn.includes(intent.cardId!))
          return {
            valid: false,
            reason: phrase("You can only unmeld cards added this turn."),
            engineEvents: [],
          };
        // The card a pile pickup or a joker swap obliged the seat to meld
        // stays melded for the turn.
        if (intent.cardId === rs.mandatoryMeldCardId) {
          return {
            valid: false,
            reason: phrase("The card you had to meld stays in its meld."),
            engineEvents: [],
          };
        }
        engineEvents.push({
          type: "move-cards",
          fromPileId: intent.fromPileId,
          toPileId: intent.toPileId,
          cardIds: [intent.cardId!],
        });
        nextRS.cardsPlayedToMeldsThisTurn =
          nextRS.cardsPlayedToMeldsThisTurn.filter(
            (id) => id !== intent.cardId
          );
        recomputeDerived(state, nextRS, engineEvents);
        return { valid: true, engineEvents };
      }
    }
  }

  return {
    valid: false,
    reason: getTurnPhaseGuidance(rs.turnPhase),
    engineEvents: [],
  };
}

const pinnacolaAiSupport: AiSupport = {
  /** Announces a hand-to-meld move the AI is left to make after melding. */
  announceOnlyMove(viewRulesState, intent) {
    const rulesState = viewRulesState as
      { cardsPlayedToMeldsThisTurn?: unknown } | null | undefined;
    const isFollowUpMove =
      Array.isArray(rulesState?.cardsPlayedToMeldsThisTurn) &&
      rulesState.cardsPlayedToMeldsThisTurn.length > 0 &&
      intent.type === "move" &&
      intent.fromPileId.endsWith("-hand") &&
      intent.toPileId !== "discard";
    return isFollowUpMove ? "Auto-applied follow-up move." : null;
  },
};

export const pinnacolaPlugin: GamePlugin = {
  id: "pinnacola",
  ruleModule: pinnacolaRules,
  validationHints: {
    sharedPileIds: [
      "deck",
      "discard",
      ...meldPileIdsForTeam("A"),
      ...meldPileIdsForTeam("B"),
    ],
    // Rules must see all hands to safely gather/redeal and validate meld flows.
    isPileAlwaysVisibleToRules: (pileId) => pileId.endsWith("-hand"),
  },
  aiSupport: pinnacolaAiSupport,
};

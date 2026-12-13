import { RANK_TO_NUM, rankNumber, type SimpleCard } from "../util/melds.js";
import type { GameRuleModule, GamePlugin } from "../interface.js";
import type {
  ValidationState,
  ValidationPileSummary,
} from "../../validation-state.js";
import type {
  ClientIntent,
  GameState,
  Scoreboard,
} from "../../../../shared/schemas.js";
import type {
  EngineEvent,
  ValidationResult,
} from "../../../../shared/validation.js";
import { projectPilesAfterEvents, type ProjectedPiles } from "../util/piles.js";
import { points, seatNotes } from "../util/seat-status.js";
import { cardsOf, standingFromLead } from "../util/standing.js";
import {
  phrase,
  seatRef,
  seatText,
  type PhraseParam,
  type Text,
} from "../../../../shared/phrase.js";
import {
  gatherAllCards,
  shuffleAllCards,
  distributeRoundRobin,
} from "../util/dealing.js";
import { stringToSeed } from "../../util/random.js";

/**
 * AI support:
 *
 * This rule module implements `listLegalIntentsForPlayer`, which returns the set
 * of legal ClientIntents for a given player in the current state.
 *
 * In particular, it uses `rulesState` to enforce turn/phase restrictions
 * (e.g. in Gin Rummy: "must-draw" vs "must-discard"), so the AI layer does
 * not need any game-specific logic.
 */

type GinPhase =
  | "dealing"
  | "first-upcard-non-dealer"
  | "first-upcard-dealer"
  | "playing"
  | "layoff"
  | "ended";
type TurnPhase = "must-draw" | "must-discard";

/** Returns a user-friendly explanation of what moves are allowed in the current phase. */
function getPhaseGuidance(phase: GinPhase, turnPhase: TurnPhase): Text {
  switch (phase) {
    case "dealing":
      return phrase("The game hasn't started yet.");
    case "first-upcard-non-dealer":
      return phrase(
        "The non-dealer may take the upcard from the discard pile, or pass and let the dealer decide."
      );
    case "first-upcard-dealer":
      return phrase(
        "The dealer may take the upcard, or pass. Then the non-dealer draws from the stock."
      );
    case "playing":
      return turnPhase === "must-draw"
        ? phrase(
            "Draw a card: from the stock, or the top card of the discard pile."
          )
        : phrase(
            "Lay out melds if you like, then discard a card to end your turn."
          );
    case "layoff":
      return phrase(
        "The other player lays off cards onto the knocker's melds, then presses Finish."
      );
    case "ended":
      return phrase("This hand is over.");
  }
}

interface GinRulesState {
  phase: GinPhase;
  hasDealt: boolean;
  dealNumber: number;
  players: string[];
  dealer: string; // The player who dealt this hand
  turnPhase: TurnPhase;
  lastDrawnCardId: number | null;
  lastDrawSource: "deck" | "discard" | null;
  knockPlayer: string | null;
  knockType: "none" | "knock" | "gin" | "blocked";
  layoffCardIds: number[];
  result: Text | null;

  // Match-level state
  matchScores: Record<string, number>;
  handWins: Record<string, number>;
  matchWinner: string | null;

  // Turn-by-turn summaries; the game log shows them
  recap: Text[];
}

const DEADWOOD_VALUE: Record<string, number> = {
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
  K: 10,
};

const GIN_BONUS = 20;
const UNDERCUT_BONUS = 10;
const BOX_BONUS = 20;
const GAME_BONUS = 100;
const MAX_KNOCK_DEADWOOD = 10;
const MATCH_POINTS_GOAL = 100;
const MELD_SLOTS = [1, 2, 3];

// -------- basic helpers --------

function getGinRulesState(raw: unknown, players: string[]): GinRulesState {
  const validPlayers = players && players.length > 0 ? players : ["P1", "P2"];
  const base: GinRulesState = {
    phase: "dealing",
    hasDealt: false,
    dealNumber: 0,
    players: validPlayers,
    dealer: validPlayers[0],
    turnPhase: "must-draw",
    lastDrawnCardId: null,
    lastDrawSource: null,
    knockPlayer: null,
    knockType: "none",
    layoffCardIds: [],
    result: null,
    matchScores: Object.fromEntries(validPlayers.map((p) => [p, 0])),
    handWins: Object.fromEntries(validPlayers.map((p) => [p, 0])),
    matchWinner: null,
    recap: [],
  };

  if (!raw || typeof raw !== "object") return base;
  const obj = raw as Partial<GinRulesState>;

  return {
    ...base,
    ...obj,
    matchScores: obj.matchScores ?? base.matchScores,
    handWins: obj.handWins ?? base.handWins,
    layoffCardIds: Array.isArray(obj.layoffCardIds)
      ? obj.layoffCardIds.filter((id): id is number => typeof id === "number")
      : base.layoffCardIds,
    recap: Array.isArray(obj.recap) ? obj.recap : base.recap,
  };
}

function getOtherPlayer(current: string, players: string[]): string {
  const idx = players.indexOf(current);
  if (idx === -1) return players[0] ?? current;
  return players[(idx + 1) % players.length];
}

function deadwoodValue(rank: string): number {
  return DEADWOOD_VALUE[rank] ?? 0;
}

function formatTurnDigest(
  playerId: string,
  rulesState: GinRulesState,
  discarded: { rank: string; suit: string }
): Text {
  const params = { player: playerId, card: formatCardLabel(discarded) };
  return rulesState.lastDrawSource === "discard"
    ? phrase(
        "{player} took from the discard pile and discarded {card}.",
        params
      )
    : phrase("{player} drew from the stock and discarded {card}.", params);
}

const SUIT_SYMBOL: Record<string, string> = {
  clubs: "♣",
  diamonds: "♦",
  hearts: "♥",
  spades: "♠",
};

function formatCardLabel(card: { rank: string; suit: string }): string {
  return `${card.rank}${SUIT_SYMBOL[card.suit] ?? card.suit}`;
}

function meldPileId(playerId: string, index: number): string {
  return `${playerId}-meld-${index}`;
}

function meldPileIdsForPlayer(playerId: string): string[] {
  return MELD_SLOTS.map((index) => meldPileId(playerId, index));
}

function isPlayerMeldPile(pileId: string, playerId: string): boolean {
  return pileId.startsWith(`${playerId}-meld-`);
}

function projectPilesFromGameState(gameState: GameState): ProjectedPiles {
  const piles: ProjectedPiles = {};
  for (const [pileId, pile] of Object.entries(gameState.piles)) {
    const cards = pile.cardIds
      .map((cid) => gameState.cards[cid])
      .filter(Boolean)
      .map((c) => ({ id: c.id, rank: c.rank, suit: c.suit }));

    piles[pileId] = {
      cardIds: [...pile.cardIds],
      cards,
      size: pile.cardIds.length,
    };
  }
  return piles;
}

function drawFromDeck(
  state: ValidationState,
  currentPlayer: string
): EngineEvent[] {
  const deck = state.piles["deck"];
  if (!deck || !deck.cards || deck.cards.length === 0) {
    throw new Error("[gin-rummy] cannot draw from empty deck");
  }
  const cards = deck.cards;
  const top = cards[cards.length - 1]; // treat last as top
  return [
    {
      type: "move-cards",
      fromPileId: "deck",
      toPileId: `${currentPlayer}-hand`,
      cardIds: [top.id],
    },
  ];
}

function drawFromDiscard(
  state: ValidationState,
  currentPlayer: string
): EngineEvent[] {
  const discard = state.piles["discard"];
  if (!discard || !discard.cards || discard.cards.length === 0) {
    throw new Error("[gin-rummy] cannot draw from empty discard");
  }
  const cards = discard.cards;
  const top = cards[cards.length - 1];
  return [
    {
      type: "move-cards",
      fromPileId: "discard",
      toPileId: `${currentPlayer}-hand`,
      cardIds: [top.id],
    },
  ];
}

// ------- meld search / scoring -------

type Meld = SimpleCard[];

type HandAnalysis = {
  melds: Meld[];
  deadwoodCards: SimpleCard[];
  deadwoodValue: number;
};

function generateMelds(cards: SimpleCard[]): number[][] {
  const n = cards.length;
  const melds: number[][] = [];

  // Sets: 3+ of same rank
  const byRank: Record<string, number[]> = {};
  for (let i = 0; i < n; i++) {
    const r = cards[i].rank;
    (byRank[r] ??= []).push(i);
  }
  for (const idxs of Object.values(byRank)) {
    if (idxs.length >= 3) {
      if (idxs.length === 3) {
        melds.push([...idxs]);
      } else if (idxs.length === 4) {
        for (let i = 0; i < 4; i++) {
          melds.push(idxs.filter((_, j) => j !== i));
        }
        melds.push([...idxs]);
      }
    }
  }

  // Runs: 3+ consecutive in same suit, Ace low only
  const bySuit: Record<string, number[]> = {};
  for (let i = 0; i < n; i++) {
    const s = cards[i].suit;
    (bySuit[s] ??= []).push(i);
  }

  for (const idxs of Object.values(bySuit)) {
    const sorted = [...idxs].sort(
      (a, b) => RANK_TO_NUM[cards[a].rank] - RANK_TO_NUM[cards[b].rank]
    );
    let start = 0;
    while (start < sorted.length) {
      let end = start;
      while (
        end + 1 < sorted.length &&
        RANK_TO_NUM[cards[sorted[end + 1]].rank] ===
          RANK_TO_NUM[cards[sorted[end]].rank] + 1
      ) {
        end++;
      }

      const len = end - start + 1;
      if (len >= 3) {
        for (let i = start; i <= end; i++) {
          for (let j = i + 2; j <= end; j++) {
            const run = sorted.slice(i, j + 1);
            melds.push(run);
          }
        }
      }

      start = end + 1;
    }
  }

  return melds;
}

function analyzeBestMelds(cards: SimpleCard[]): HandAnalysis {
  const n = cards.length;
  if (n === 0) {
    return { melds: [], deadwoodCards: [], deadwoodValue: 0 };
  }

  const meldIdxs = generateMelds(cards);

  if (meldIdxs.length === 0) {
    const deadVal = cards.reduce((sum, c) => sum + deadwoodValue(c.rank), 0);
    return { melds: [], deadwoodCards: [...cards], deadwoodValue: deadVal };
  }

  meldIdxs.sort((a, b) => b.length - a.length);

  let bestDeadwood = Infinity;
  let bestMask = 0;

  const cardValues = cards.map((c) => deadwoodValue(c.rank));

  function backtrack(i: number, usedMask: number) {
    if (i === meldIdxs.length) {
      let dead = 0;
      for (let k = 0; k < n; k++) {
        if (!(usedMask & (1 << k))) {
          dead += cardValues[k];
        }
      }
      if (dead < bestDeadwood) {
        bestDeadwood = dead;
        bestMask = usedMask;
      }
      return;
    }

    backtrack(i + 1, usedMask);

    const meld = meldIdxs[i];
    let mask = 0;
    for (const idx of meld) {
      const bit = 1 << idx;
      if (usedMask & bit) {
        return;
      }
      mask |= bit;
    }
    backtrack(i + 1, usedMask | mask);
  }

  backtrack(0, 0);

  const chosenMelds: Meld[] = [];
  const deadwoodCards: SimpleCard[] = [];

  let maskLeft = bestMask;
  for (const meld of meldIdxs) {
    const meldMask = meld.reduce((m, idx) => m | (1 << idx), 0);
    if ((maskLeft & meldMask) === meldMask) {
      chosenMelds.push(meld.map((i) => cards[i]));
      maskLeft &= ~meldMask;
    }
  }

  for (let k = 0; k < n; k++) {
    if (!(bestMask & (1 << k))) {
      deadwoodCards.push(cards[k]);
    }
  }

  return {
    melds: chosenMelds,
    deadwoodCards,
    deadwoodValue: bestDeadwood === Infinity ? 0 : bestDeadwood,
  };
}

function minDeadwoodAfterDiscard(cards: SimpleCard[]): number {
  if (cards.length === 0) return 0;
  let best = Infinity;
  for (const card of cards) {
    const remaining = cards.filter((c) => c.id !== card.id);
    const analysis = analyzeBestMelds(remaining);
    if (analysis.deadwoodValue < best) {
      best = analysis.deadwoodValue;
    }
  }
  return best === Infinity ? 0 : best;
}

/**
 * The melds of the best arrangement that still lets the player knock after
 * one discard, as card id sets; null when no arrangement can knock.
 */
function knockingMelds(cards: SimpleCard[]): Set<number>[] | null {
  let best: HandAnalysis | null = null;
  for (const card of cards) {
    const analysis = analyzeBestMelds(cards.filter((c) => c.id !== card.id));
    if (!best || analysis.deadwoodValue < best.deadwoodValue) best = analysis;
  }
  if (!best || best.deadwoodValue > MAX_KNOCK_DEADWOOD) return null;
  return best.melds.map((meld) => new Set(meld.map((card) => card.id)));
}

function validateMeld(cards: SimpleCard[]): Text | null {
  if (cards.length < 3) {
    return phrase("A meld needs at least three cards.");
  }

  const sameRank = cards.every((c) => c.rank === cards[0].rank);
  if (sameRank) {
    if (cards.length > 4) {
      return phrase("A set has at most four cards.");
    }
    return null;
  }

  const sameSuit = cards.every((c) => c.suit === cards[0].suit);
  if (!sameSuit) {
    return phrase(
      "A meld is three or four cards of one rank, or a run in one suit."
    );
  }

  const nums = cards.map((c) => RANK_TO_NUM[c.rank]).sort((a, b) => a - b);
  for (let i = 1; i < nums.length; i++) {
    if (nums[i] !== nums[i - 1] + 1) {
      return phrase("A run must be in sequence, with no gaps.");
    }
  }

  return null;
}

function canAddToMeld(meldCards: SimpleCard[], card: SimpleCard): boolean {
  if (meldCards.length === 0) return true;
  if (meldCards.length === 1) {
    const base = meldCards[0];
    if (card.rank === base.rank) {
      return true;
    }
    if (card.suit !== base.suit) return false;
    const baseNum = rankNumber(base.rank);
    const cardNum = rankNumber(card.rank);
    if (baseNum === -1 || cardNum === -1) return false;
    return cardNum === baseNum - 1 || cardNum === baseNum + 1;
  }

  const sameRank = meldCards.every((c) => c.rank === meldCards[0].rank);
  if (sameRank) {
    if (card.rank !== meldCards[0].rank) return false;
    const size = meldCards.length + 1;
    return size <= 4;
  }

  const sameSuit = meldCards.every((c) => c.suit === meldCards[0].suit);
  if (!sameSuit || card.suit !== meldCards[0].suit) return false;

  const nums = meldCards.map((c) => rankNumber(c.rank)).sort((a, b) => a - b);
  const min = nums[0];
  const max = nums[nums.length - 1];
  const rv = rankNumber(card.rank);
  if (rv === -1 || min === -1 || max === -1) return false;

  if (meldCards.length === 1) {
    return rv === min - 1 || rv === max + 1;
  }

  return rv === min - 1 || rv === max + 1;
}

type MeldInfo = {
  melds: Meld[];
  meldCards: SimpleCard[];
  invalidReason: Text | null;
};

function collectMeldInfo(
  projected: ProjectedPiles,
  playerId: string
): MeldInfo {
  const melds: Meld[] = [];
  const meldCards: SimpleCard[] = [];
  let invalidReason: Text | null = null;

  for (const pileId of meldPileIdsForPlayer(playerId)) {
    const cards = projected[pileId]?.cards ?? [];
    if (cards.length === 0) continue;
    meldCards.push(...cards);
    const err = validateMeld(cards);
    if (err) {
      invalidReason ??= phrase("One of your melds isn't valid. {problem}", {
        problem: err,
      });
    } else {
      melds.push(cards);
    }
  }

  return { melds, meldCards, invalidReason };
}

function computeDeadwoodForScoreboard(
  projected: ProjectedPiles,
  playerId: string
): HandAnalysis {
  const hand = projected[`${playerId}-hand`]?.cards ?? [];
  const meldInfo = collectMeldInfo(projected, playerId);

  if (meldInfo.meldCards.length === 0) {
    return analyzeBestMelds(hand);
  }

  const deadwoodCards = meldInfo.invalidReason
    ? [...hand, ...meldInfo.meldCards]
    : [...hand];
  const deadwoodTotal = deadwoodCards.reduce(
    (sum, c) => sum + deadwoodValue(c.rank),
    0
  );

  return {
    melds: meldInfo.invalidReason ? [] : meldInfo.melds,
    deadwoodCards,
    deadwoodValue: deadwoodTotal,
  };
}

function computeDeadwoodManual(
  projected: ProjectedPiles,
  playerId: string
): { deadwoodValue: number; invalidReason: Text | null } {
  const hand = projected[`${playerId}-hand`]?.cards ?? [];
  const meldInfo = collectMeldInfo(projected, playerId);
  const deadwoodCards = meldInfo.invalidReason
    ? [...hand, ...meldInfo.meldCards]
    : [...hand];
  const deadwoodTotal = deadwoodCards.reduce(
    (sum, c) => sum + deadwoodValue(c.rank),
    0
  );

  return {
    deadwoodValue: deadwoodTotal,
    invalidReason: meldInfo.invalidReason,
  };
}

function canLayOffToMeld(card: SimpleCard, meld: Meld): boolean {
  if (meld.length < 3) return false;
  if (validateMeld(meld)) return false;

  const sameRank = meld.every((c) => c.rank === meld[0].rank);
  if (sameRank) {
    return card.rank === meld[0].rank && meld.length < 4;
  }

  const suit = meld[0].suit;
  if (!meld.every((c) => c.suit === suit)) return false;
  if (card.suit !== suit) return false;

  const nums = meld.map((c) => RANK_TO_NUM[c.rank]).sort((a, b) => a - b);
  const min = nums[0];
  const max = nums[nums.length - 1];
  const rv = RANK_TO_NUM[card.rank];

  return rv === min - 1 || rv === max + 1;
}

// ------- Scoreboard and winner -------

type GinHandScore = {
  deadwood: Record<string, number>;
  handPoints: Record<string, number>;
  status: Text;
};

function computeHandScore(
  projected: ProjectedPiles,
  rulesState: GinRulesState,
  name: (seat: string) => PhraseParam
): GinHandScore {
  const [p1, p2] = rulesState.players;

  const knockPlayer = rulesState.knockPlayer;
  const knockType = rulesState.knockType;

  const deadwood: Record<string, number> = { [p1]: 0, [p2]: 0 };
  const handPoints: Record<string, number> = { [p1]: 0, [p2]: 0 };
  let status: Text = "";

  if (!knockPlayer || knockType === "blocked" || knockType === "none") {
    const a1 = computeDeadwoodForScoreboard(projected, p1);
    const a2 = computeDeadwoodForScoreboard(projected, p2);
    deadwood[p1] = a1.deadwoodValue;
    deadwood[p2] = a2.deadwoodValue;
    status =
      knockType === "blocked"
        ? phrase("Blocked hand (no score)")
        : phrase("In progress");
    return { deadwood, handPoints, status };
  }

  const defender = knockPlayer === p1 ? p2 : p1;
  const knockerHand = projected[`${knockPlayer}-hand`]?.cards ?? [];
  const knockerDeadwood = knockerHand.reduce(
    (sum, c) => sum + deadwoodValue(c.rank),
    0
  );
  const defenderAnalysis =
    knockType === "knock"
      ? computeDeadwoodManual(projected, defender)
      : computeDeadwoodForScoreboard(projected, defender);

  if (knockType === "gin") {
    deadwood[knockPlayer] = 0;
    deadwood[defender] = defenderAnalysis.deadwoodValue;
    const pts = GIN_BONUS + deadwood[defender];
    handPoints[knockPlayer] = pts;
    status = phrase("Gin by {player}", { player: name(knockPlayer) });
    return { deadwood, handPoints, status };
  }

  deadwood[knockPlayer] = knockerDeadwood;
  deadwood[defender] = defenderAnalysis.deadwoodValue;

  if (knockerDeadwood < defenderAnalysis.deadwoodValue) {
    const pts = defenderAnalysis.deadwoodValue - knockerDeadwood;
    handPoints[knockPlayer] = pts;
    status = phrase("Knock by {player}", { player: name(knockPlayer) });
  } else {
    const diff = knockerDeadwood - defenderAnalysis.deadwoodValue;
    const pts = UNDERCUT_BONUS + diff;
    handPoints[defender] = pts;
    status = phrase("Undercut by {player}", { player: name(defender) });
  }

  if (rulesState.phase === "layoff") {
    status = phrase("Laying off (knock by {player})", {
      player: name(knockPlayer),
    });
  }

  return { deadwood, handPoints, status };
}

function finalizeHand(
  state: ValidationState,
  rulesState: GinRulesState,
  engineEvents: EngineEvent[]
): GinRulesState {
  const projected = projectPilesAfterEvents(state, engineEvents);
  const scoringState: GinRulesState = { ...rulesState, phase: "ended" };
  // The hand summary is kept in rulesState for the game log; it names seats
  // by id so that saved games replay to the same state.
  const handScore = computeHandScore(projected, scoringState, (seat) => seat);

  // Collapse recap to hand summary
  const [p1, p2] = rulesState.players;
  const scoreParams = {
    n: rulesState.dealNumber,
    status: handScore.status,
    p1,
    p2,
    points1: handScore.handPoints[p1],
    points2: handScore.handPoints[p2],
  };
  const handSummary = phrase(
    "Hand {n}: {status}. Points: {p1}={points1}, {p2}={points2}.",
    scoreParams
  );

  const nextRulesState: GinRulesState = {
    ...scoringState,
    hasDealt: false,
    layoffCardIds: [],
    result: phrase(
      "Hand {n} result: {status}. Scores: {p1}={points1}, {p2}={points2}.",
      scoreParams
    ),
    recap: [handSummary],
  };

  for (const p of rulesState.players) {
    const pts = handScore.handPoints[p];
    if (pts > 0) {
      nextRulesState.matchScores[p] += pts;
      nextRulesState.handWins[p] += 1;
      nextRulesState.dealer = p;

      if (nextRulesState.matchScores[p] >= MATCH_POINTS_GOAL) {
        nextRulesState.matchWinner = p;
      }
    }
  }

  engineEvents.push({ type: "set-current-player", player: null });
  if (nextRulesState.matchWinner) {
    engineEvents.push({
      type: "set-winner",
      winner: nextRulesState.matchWinner,
    });
  }

  return nextRulesState;
}

function calculateMatchTotals(rulesState: GinRulesState): {
  scores: Record<string, number>;
  bonus: Record<string, Text>;
} {
  const totals: Record<string, number> = {};
  const bonusDesc: Record<string, Text> = {};

  for (const p of rulesState.players) {
    let score = rulesState.matchScores[p];
    const wins = rulesState.handWins[p];

    const isWinner = rulesState.matchWinner === p;
    if (isWinner) {
      const other = getOtherPlayer(p, rulesState.players);
      const opponentScore = rulesState.matchScores[other];

      const gameBonus = opponentScore === 0 ? 2 * GAME_BONUS : GAME_BONUS;
      const boxesBonus = wins * BOX_BONUS;

      score += gameBonus + boxesBonus;
      const params = { game: gameBonus, boxes: boxesBonus };
      bonusDesc[p] =
        opponentScore === 0
          ? phrase("Shutout! Game +{game}, Boxes +{boxes}", params)
          : phrase("Game +{game}, Boxes +{boxes}", params);
    } else if (rulesState.matchWinner) {
      const boxesBonus = wins * BOX_BONUS;
      score += boxesBonus;
      bonusDesc[p] = phrase("Boxes +{boxes}", { boxes: boxesBonus });
    }

    totals[p] = score;
  }

  return { scores: totals, bonus: bonusDesc };
}

function buildScoreboard(
  projected: ProjectedPiles,
  rulesState: GinRulesState,
  viewerId: string
): Scoreboard[] {
  const players = rulesState.players;
  const { deadwood, handPoints, status } = computeHandScore(
    projected,
    rulesState,
    seatRef
  );
  const { scores: matchTotals, bonus: matchBonuses } =
    calculateMatchTotals(rulesState);

  const canSeePrivateFor = (pid: string) => {
    if (viewerId === "__god__") return true;
    if (rulesState.phase === "ended") return true;
    return viewerId === pid;
  };

  const handScore: Scoreboard = {
    id: "gin-rummy-hand",
    title: phrase("This hand"),
    rows: 4,
    cols: players.length + 1,
    cells: [
      { row: 0, col: 0, text: phrase("Category"), role: "header" },
      ...players.map((p, i) => ({
        row: 0,
        col: i + 1,
        text: seatText(p),
        role: "header" as const,
        align: "center" as const,
      })),

      { row: 1, col: 0, text: phrase("Deadwood"), role: "body" },
      ...players.map((p, i) => ({
        row: 1,
        col: i + 1,
        text: canSeePrivateFor(p) ? String(deadwood[p]) : "—",
        role: "body" as const,
        align: "center" as const,
      })),

      { row: 2, col: 0, text: phrase("Points"), role: "total" },
      ...players.map((p, i) => ({
        row: 2,
        col: i + 1,
        text: String(handPoints[p]),
        role: "total" as const,
        align: "center" as const,
      })),

      { row: 3, col: 0, text: phrase("Status"), role: "body" },
      {
        row: 3,
        col: 1,
        text: status,
        role: "body",
        align: "left",
        colspan: players.length,
      },
    ],
  };

  const matchScore: Scoreboard = {
    id: "gin-rummy-match",
    title: phrase("Match score (goal: {goal})", {
      goal: MATCH_POINTS_GOAL,
    }),
    rows: 4,
    cols: players.length + 1,
    cells: [
      { row: 0, col: 0, text: phrase("Player"), role: "header" },
      ...players.map((p, i) => ({
        row: 0,
        col: i + 1,
        text: seatText(p),
        role: "header" as const,
        align: "center" as const,
      })),

      { row: 1, col: 0, text: phrase("Base Score"), role: "body" },
      ...players.map((p, i) => ({
        row: 1,
        col: i + 1,
        text: String(rulesState.matchScores[p]),
        role: "body" as const,
        align: "center" as const,
      })),

      { row: 2, col: 0, text: phrase("Bonuses"), role: "body" },
      ...players.map((p, i) => ({
        row: 2,
        col: i + 1,
        text: matchBonuses[p] || "—",
        role: "body" as const,
        align: "center" as const,
      })),

      { row: 3, col: 0, text: phrase("Total"), role: "total" },
      ...players.map((p, i) => ({
        row: 3,
        col: i + 1,
        text: String(matchTotals[p]),
        role: "total" as const,
        align: "center" as const,
      })),
    ],
  };

  return [handScore, matchScore];
}

function topCardId(pile: ValidationPileSummary | null): number | null {
  if (!pile || !pile.topCard) return null;
  return pile.topCard.id;
}

function cardsInPile(state: ValidationState, pileId: string): SimpleCard[] {
  const pile = state.piles[pileId];
  if (!pile?.cards) return [];
  return pile.cards;
}

function findHandPileIdForPlayer(
  state: ValidationState,
  playerId: string
): string {
  return `${playerId}-hand`;
}

// ------- Action derivation -------

function deriveActions(
  state: ValidationState,
  rulesState: GinRulesState,
  currentPlayerId: string | null
) {
  if (rulesState.phase === "ended" || rulesState.matchWinner)
    return { rows: 0, cols: 0, cells: [] };
  if (!currentPlayerId) return { rows: 0, cols: 0, cells: [] };

  const cells: {
    id: string;
    label: Text;
    row: number;
    col: number;
    enabled: boolean;
  }[] = [];

  if (
    rulesState.phase === "first-upcard-non-dealer" ||
    rulesState.phase === "first-upcard-dealer"
  ) {
    cells.push({
      id: "pass",
      label: phrase("Pass"),
      row: 0,
      col: 0,
      enabled: true,
    });
  } else if (rulesState.phase === "layoff") {
    cells.push({
      id: "finish",
      label: phrase("Finish"),
      row: 0,
      col: 0,
      enabled: true,
    });
  }

  return {
    rows: cells.length > 0 ? 1 : 0,
    cols: cells.length > 0 ? 1 : 0,
    cells,
  };
}

// ------- main rule module -------

/**
 * Generate multi-card meld candidates from a hand.
 * Returns arrays of card IDs that form valid sets or runs.
 *
 * Rules:
 * - Set: 3+ cards of same rank
 * - Run: 3+ consecutive same suit
 */
function generateGinMeldCandidates(hand: SimpleCard[]): number[][] {
  if (hand.length < 3) return [];

  const melds: number[][] = [];

  // Generate sets (3+ same rank)
  const byRank = new Map<string, SimpleCard[]>();
  for (const card of hand) {
    if (!byRank.has(card.rank)) byRank.set(card.rank, []);
    byRank.get(card.rank)!.push(card);
  }

  for (const cards of byRank.values()) {
    if (cards.length >= 3) {
      // Generate all sizes from 3 to max
      for (let size = 3; size <= cards.length; size++) {
        melds.push(cards.slice(0, size).map((c) => c.id));
      }
    }
  }

  // Generate runs (3+ consecutive same suit)
  const bySuit = new Map<string, SimpleCard[]>();
  for (const card of hand) {
    if (!bySuit.has(card.suit)) bySuit.set(card.suit, []);
    bySuit.get(card.suit)!.push(card);
  }

  for (const cards of bySuit.values()) {
    if (cards.length < 3) continue;

    // Sort by rank value
    const sorted = cards
      .map((c) => ({ card: c, rankNum: RANK_TO_NUM[c.rank] ?? 0 }))
      .sort((a, b) => a.rankNum - b.rankNum);

    // Find consecutive sequences
    let start = 0;
    while (start < sorted.length) {
      let end = start;
      while (
        end + 1 < sorted.length &&
        sorted[end + 1].rankNum === sorted[end].rankNum + 1
      ) {
        end++;
      }

      const len = end - start + 1;
      if (len >= 3) {
        // Generate all runs of length 3 or more from this sequence
        for (let runStart = start; runStart <= end - 2; runStart++) {
          for (let runEnd = runStart + 2; runEnd <= end; runEnd++) {
            const run = sorted
              .slice(runStart, runEnd + 1)
              .map((item) => item.card.id);
            melds.push(run);
          }
        }
      }

      start = end + 1;
    }
  }

  return melds;
}

export const ginRules: GameRuleModule = {
  evaluateForSeat(state, seat) {
    const players = state.players.map((p) => p.id);
    const rulesState = getGinRulesState(state.rulesState, players);
    const worth: Record<string, number> = {};
    for (const p of players) worth[p] = rulesState.matchScores[p] ?? 0;
    if (rulesState.phase === "layoff") {
      const { handPoints } = computeHandScore(
        projectPilesFromGameState(state),
        rulesState,
        (p) => p
      );
      for (const p of players) worth[p] += handPoints[p] ?? 0;
    } else if (
      rulesState.hasDealt &&
      rulesState.phase !== "ended" &&
      rulesState.phase !== "dealing"
    ) {
      // Before a knock the hand is worth the deadwood difference, as a knock
      // would score it. A player may rearrange melds on their turn, so hand
      // and laid-down cards are counted together at their best; a player
      // holding 11 cards still discards one.
      for (const p of players) {
        const cards = [
          ...cardsOf(state, `${p}-hand`),
          ...meldPileIdsForPlayer(p).flatMap((id) => cardsOf(state, id)),
        ];
        const deadwood =
          cards.length > 10
            ? minDeadwoodAfterDiscard(cards)
            : analyzeBestMelds(cards).deadwoodValue;
        for (const other of players) {
          if (other !== p) worth[other] += deadwood;
        }
      }
    }
    const best = Math.max(
      ...players.filter((p) => p !== seat).map((p) => worth[p])
    );
    return standingFromLead(worth[seat] - best, 40);
  },

  deriveScoreboardsForView(
    gameState: GameState,
    viewerId: string
  ): Scoreboard[] {
    const players = gameState.players.map((p) => p.id);
    const rulesState = getGinRulesState(gameState.rulesState, players);
    const projected = projectPilesFromGameState(gameState);
    return buildScoreboard(projected, rulesState, viewerId);
  },

  deriveSeatStatusForView(gameState) {
    const players = gameState.players.map((p) => p.id);
    const rulesState = getGinRulesState(gameState.rulesState, players);
    const { scores } = calculateMatchTotals(rulesState);
    return seatNotes(rulesState.players, (seatId) =>
      points(scores[seatId] ?? 0)
    );
  },

  listLegalIntentsForPlayer(
    state: ValidationState,
    playerId: string
  ): ClientIntent[] {
    const players = Object.keys(state.piles)
      .filter((id) => id.endsWith("-hand"))
      .map((id) => id.replace("-hand", ""))
      .sort();
    const rulesState = getGinRulesState(state.rulesState, players);
    const turnPhase = rulesState.turnPhase;

    const intents: ClientIntent[] = [];
    const gameId = state.gameId;

    if (state.winner || rulesState.matchWinner) {
      return intents;
    }

    // A finished hand waits for start-game to deal the next one.
    if (!rulesState.hasDealt) {
      intents.push({ type: "action", gameId, playerId, action: "start-game" });
      return intents;
    }

    if (rulesState.phase === "ended") {
      return intents;
    }

    if (state.currentPlayer && state.currentPlayer !== playerId) {
      return intents;
    }

    if (
      rulesState.phase === "first-upcard-non-dealer" ||
      rulesState.phase === "first-upcard-dealer"
    ) {
      intents.push({ type: "action", gameId, playerId, action: "pass" });
      const playerHandPileId = findHandPileIdForPlayer(state, playerId);
      const discardTop = topCardId(state.piles["discard"] ?? null);
      if (discardTop !== null) {
        intents.push({
          type: "move",
          gameId,
          playerId,
          fromPileId: "discard",
          toPileId: playerHandPileId,
          cardId: discardTop,
        });
      }
      return intents.filter((intent) => this.validate(state, intent).valid);
    }

    if (rulesState.phase === "layoff") {
      if (rulesState.knockType !== "knock" || !rulesState.knockPlayer) {
        return intents;
      }
      const defender = getOtherPlayer(rulesState.knockPlayer, players);
      if (defender !== playerId) return intents;

      intents.push({ type: "action", gameId, playerId, action: "finish" });

      const handPileId = findHandPileIdForPlayer(state, playerId);
      const handCards = cardsInPile(state, handPileId);
      const knocker = rulesState.knockPlayer;
      const defenderMelds = meldPileIdsForPlayer(defender);

      // Generate multi-card meld candidates for defender's own melds
      // This allows the AI to form new melds efficiently to reduce deadwood
      const meldCandidates = generateGinMeldCandidates(handCards);
      const cardsCoveredByMultiMeld = new Set<number>();
      for (const cardIds of meldCandidates) {
        for (const meldPileId of defenderMelds) {
          const pileSize = state.piles[meldPileId]?.size ?? 0;
          if (pileSize === 0) {
            const candidate: ClientIntent = {
              type: "move",
              gameId,
              playerId,
              fromPileId: handPileId,
              toPileId: meldPileId,
              cardIds,
            };
            if (this.validate(state, candidate).valid) {
              intents.push(candidate);
              // Track cards covered by this multi-card meld
              for (const id of cardIds) {
                cardsCoveredByMultiMeld.add(id);
              }
            }
            break; // Only add to first empty meld pile
          }
        }
      }

      // Single card layoffs to knocker's melds (always needed - these are layoffs)
      for (const card of handCards) {
        for (const meldPileId of meldPileIdsForPlayer(knocker)) {
          const candidate: ClientIntent = {
            type: "move",
            gameId,
            playerId,
            fromPileId: handPileId,
            toPileId: meldPileId,
            cardId: card.id,
          };
          if (this.validate(state, candidate).valid) {
            intents.push(candidate);
          }
        }
      }

      // Single card moves to defender's own melds (extending only)
      // Skip cards already covered by multi-card meld candidates (reduces AI noise)
      for (const card of handCards) {
        if (cardsCoveredByMultiMeld.has(card.id)) continue;
        for (const meldPileId of defenderMelds) {
          const existingMeldSize = state.piles[meldPileId]?.size ?? 0;
          // Only allow single-card additions to existing melds with 3+ cards
          if (existingMeldSize < 3) continue;
          const candidate: ClientIntent = {
            type: "move",
            gameId,
            playerId,
            fromPileId: handPileId,
            toPileId: meldPileId,
            cardId: card.id,
          };
          if (this.validate(state, candidate).valid) {
            intents.push(candidate);
          }
        }
      }

      // Allow taking cards back from defender's own melds, but only if remaining cards form valid meld
      for (const meldPileId of defenderMelds) {
        const meldCards = cardsInPile(state, meldPileId);
        for (const card of meldCards) {
          // Check if remaining cards would still form a valid meld (3+ cards)
          const remainingCards = meldCards.filter((c) => c.id !== card.id);
          if (remainingCards.length > 0 && remainingCards.length < 3) {
            // Would leave invalid meld, skip this candidate
            continue;
          }
          const candidate: ClientIntent = {
            type: "move",
            gameId,
            playerId,
            fromPileId: meldPileId,
            toPileId: handPileId,
            cardId: card.id,
          };
          if (this.validate(state, candidate).valid) {
            intents.push(candidate);
          }
        }
      }

      for (const fromMeld of defenderMelds) {
        const fromCards = cardsInPile(state, fromMeld);
        for (const card of fromCards) {
          for (const toMeld of defenderMelds) {
            if (fromMeld === toMeld) continue;
            // Skip single-card moves to empty meld piles (prevents breaking up melds)
            const toMeldCards = cardsInPile(state, toMeld);
            if (toMeldCards.length === 0) continue;
            const candidate: ClientIntent = {
              type: "move",
              gameId,
              playerId,
              fromPileId: fromMeld,
              toPileId: toMeld,
              cardId: card.id,
            };
            if (this.validate(state, candidate).valid) {
              intents.push(candidate);
            }
          }
        }
      }

      // Note: Removed the illegal candidate generation that allowed moving cards from knocker's melds to defender's hand
      // During layoff, the defender cannot take cards from the knocker's melds - they can only lay off their own cards

      return intents;
    }

    const playerHandPileId = findHandPileIdForPlayer(state, playerId);

    if (turnPhase === "must-draw") {
      const candidates: ClientIntent[] = [];
      const deckTop = topCardId(state.piles["deck"] ?? null);
      if (deckTop !== null) {
        candidates.push({
          type: "move",
          gameId,
          playerId,
          fromPileId: "deck",
          toPileId: playerHandPileId,
          cardId: deckTop,
        });
      }
      const discardTop = topCardId(state.piles["discard"] ?? null);
      if (discardTop !== null) {
        candidates.push({
          type: "move",
          gameId,
          playerId,
          fromPileId: "discard",
          toPileId: playerHandPileId,
          cardId: discardTop,
        });
      }
      for (const c of candidates) {
        if (this.validate(state, c).valid) {
          intents.push(c);
        }
      }
    } else if (turnPhase === "must-discard") {
      const handCards = cardsInPile(state, playerHandPileId);

      // Generate multi-card meld candidates for AI efficiency
      const meldCandidates = generateGinMeldCandidates(handCards);
      const knockPlan =
        meldCandidates.length > 0 ? knockingMelds(handCards) : null;
      const cardsCoveredByMultiMeld = new Set<number>();
      for (const cardIds of meldCandidates) {
        // Offer only melds from an arrangement that can knock; laying another
        // meld can leave no legal discard.
        if (!knockPlan?.some((meld) => cardIds.every((id) => meld.has(id)))) {
          continue;
        }
        // Determine which meld pile to use - use first empty meld pile
        const meldPiles = meldPileIdsForPlayer(playerId);
        for (const meldPileId of meldPiles) {
          const pileSize = state.piles[meldPileId]?.size ?? 0;
          if (pileSize === 0) {
            const candidate: ClientIntent = {
              type: "move",
              gameId,
              playerId,
              fromPileId: playerHandPileId,
              toPileId: meldPileId,
              cardIds,
            };
            if (this.validate(state, candidate).valid) {
              intents.push(candidate);
              // Track cards covered by this multi-card meld
              for (const id of cardIds) {
                cardsCoveredByMultiMeld.add(id);
              }
            }
            break; // Only add to first empty meld pile
          }
        }
      }

      // Keep single-card discards (always needed)
      for (const card of handCards) {
        const candidate: ClientIntent = {
          type: "move",
          gameId,
          playerId,
          fromPileId: playerHandPileId,
          toPileId: "discard",
          cardId: card.id,
        };
        if (this.validate(state, candidate).valid) {
          intents.push(candidate);
        }
      }

      // Single-card melds for extending existing melds only
      // Skip cards already covered by multi-card meld candidates (reduces AI noise)
      for (const card of handCards) {
        if (cardsCoveredByMultiMeld.has(card.id)) continue;
        for (const meldPileId of meldPileIdsForPlayer(playerId)) {
          const existingMeldSize = state.piles[meldPileId]?.size ?? 0;
          // Only allow single-card additions to existing melds with 3+ cards
          if (existingMeldSize < 3) continue;
          const candidate: ClientIntent = {
            type: "move",
            gameId,
            playerId,
            fromPileId: playerHandPileId,
            toPileId: meldPileId,
            cardId: card.id,
          };
          if (this.validate(state, candidate).valid) {
            intents.push(candidate);
          }
        }
      }

      // Melds laid down this turn may leave too much deadwood to knock, so no
      // discard is legal; then every meld card may come back to rearrange.
      const canDiscard = intents.some(
        (intent) => intent.type === "move" && intent.toPileId === "discard"
      );

      // Allow taking cards back from melds, but only if remaining cards form valid meld
      for (const meldPileId of meldPileIdsForPlayer(playerId)) {
        const meldCards = cardsInPile(state, meldPileId);
        for (const card of meldCards) {
          // Check if remaining cards would still form a valid meld (3+ cards)
          const remainingCards = meldCards.filter((c) => c.id !== card.id);
          if (
            canDiscard &&
            remainingCards.length > 0 &&
            remainingCards.length < 3
          ) {
            // Would leave invalid meld, skip this candidate
            continue;
          }
          const candidate: ClientIntent = {
            type: "move",
            gameId,
            playerId,
            fromPileId: meldPileId,
            toPileId: playerHandPileId,
            cardId: card.id,
          };
          if (this.validate(state, candidate).valid) {
            intents.push(candidate);
          }
        }
      }

      for (const fromMeld of meldPileIdsForPlayer(playerId)) {
        const fromCards = cardsInPile(state, fromMeld);
        // As with taking a card back, a move must not break a valid meld
        // while the hand can still be ended; bots can otherwise strand
        // the broken meld's cards and never find a legal discard.
        if (canDiscard && fromCards.length > 1 && fromCards.length <= 3) {
          continue;
        }
        for (const card of fromCards) {
          for (const toMeld of meldPileIdsForPlayer(playerId)) {
            if (fromMeld === toMeld) continue;
            // Skip single-card moves to empty meld piles (prevents breaking up melds)
            const toMeldCards = cardsInPile(state, toMeld);
            if (toMeldCards.length === 0) continue;
            const candidate: ClientIntent = {
              type: "move",
              gameId,
              playerId,
              fromPileId: fromMeld,
              toPileId: toMeld,
              cardId: card.id,
            };
            if (this.validate(state, candidate).valid) {
              intents.push(candidate);
            }
          }
        }
      }
    }

    return intents;
  },

  listLegalIntentsForView(
    state: ValidationState,
    playerId: string
  ): ClientIntent[] {
    const baseIntents = this.listLegalIntentsForPlayer?.(state, playerId) ?? [];
    const intents: ClientIntent[] = [];
    const seen = new Set<string>();

    const intentKey = (intent: ClientIntent): string => {
      if (intent.type === "action") {
        return `action:${intent.action}`;
      }
      const cardId = intent.cardId ?? "";
      const cardIds = intent.cardIds?.join(",") ?? "";
      return `move:${intent.fromPileId}:${intent.toPileId}:${cardId}:${cardIds}`;
    };

    const pushIntent = (intent: ClientIntent) => {
      const key = intentKey(intent);
      if (seen.has(key)) return;
      seen.add(key);
      intents.push(intent);
    };

    for (const intent of baseIntents) {
      if (intent.type === "move" && intent.cardIds !== undefined) continue;
      pushIntent(intent);
    }

    const players = Object.keys(state.piles)
      .filter((id) => id.endsWith("-hand"))
      .map((id) => id.replace("-hand", ""))
      .sort();
    const rulesState = getGinRulesState(state.rulesState, players);

    if (
      state.winner ||
      rulesState.phase === "ended" ||
      rulesState.matchWinner
    ) {
      return intents;
    }

    if (state.currentPlayer && state.currentPlayer !== playerId) {
      return intents;
    }

    const canRearrange =
      (rulesState.phase === "playing" &&
        rulesState.turnPhase === "must-discard") ||
      (rulesState.phase === "layoff" &&
        rulesState.knockType === "knock" &&
        rulesState.knockPlayer &&
        getOtherPlayer(rulesState.knockPlayer, players) === playerId);

    if (!canRearrange) {
      return intents;
    }

    const gameId = state.gameId;
    const handPileId = findHandPileIdForPlayer(state, playerId);
    const handCards = cardsInPile(state, handPileId);
    const meldPiles = meldPileIdsForPlayer(playerId);

    const maybeAddMove = (
      fromPileId: string,
      toPileId: string,
      cardId: number
    ) => {
      const candidate: ClientIntent = {
        type: "move",
        gameId,
        playerId,
        fromPileId,
        toPileId,
        cardId,
      };
      if (this.validate(state, candidate).valid) {
        pushIntent(candidate);
      }
    };

    for (const card of handCards) {
      for (const meldPileId of meldPiles) {
        maybeAddMove(handPileId, meldPileId, card.id);
      }
    }

    for (const fromMeld of meldPiles) {
      const meldCards = cardsInPile(state, fromMeld);
      for (const card of meldCards) {
        maybeAddMove(fromMeld, handPileId, card.id);
        for (const toMeld of meldPiles) {
          if (toMeld === fromMeld) continue;
          maybeAddMove(fromMeld, toMeld, card.id);
        }
      }
    }

    return intents;
  },

  deriveDisplay(state: ValidationState) {
    const players = Object.keys(state.piles)
      .filter((id) => id.endsWith("-hand"))
      .map((id) => id.replace("-hand", ""))
      .sort();
    const rulesState = getGinRulesState(state.rulesState, players);
    return {
      actions: deriveActions(state, rulesState, state.currentPlayer),
      scoreboards: buildScoreboard(
        projectPilesAfterEvents(state, []),
        rulesState,
        "__spectator__"
      ),
    };
  },

  validate(state: ValidationState, intent: ClientIntent): ValidationResult {
    const players = Object.keys(state.piles)
      .filter((id) => id.endsWith("-hand"))
      .map((id) => id.replace("-hand", ""))
      .sort();
    const rulesState = getGinRulesState(state.rulesState, players);
    const engineEvents: EngineEvent[] = [];
    let nextRulesState: GinRulesState = { ...rulesState };

    if (!rulesState.hasDealt) {
      if (intent.type !== "action" || intent.action !== "start-game") {
        return {
          valid: false,
          reason: phrase("The game hasn't started yet."),
          engineEvents: [],
        };
      }

      // The first dealer is drawn by lot from the seed; afterwards the stored
      // dealer stands (a scenario may also pin the first one).
      const storedDealer = (state.rulesState as Partial<GinRulesState> | null)
        ?.dealer;
      const dealer =
        storedDealer ??
        players[stringToSeed(state.seed || "GIN") % players.length];

      const nextDealNumber = rulesState.dealNumber + 1;

      engineEvents.push(...gatherAllCards(state));

      const shuffledCardIds = shuffleAllCards(state, nextDealNumber, "GIN");

      // Add hand start to recap (keeps previous hand summaries)
      const handStartMsg = phrase("Hand {n} started (dealer: {dealer}).", {
        n: nextDealNumber,
        dealer,
      });
      nextRulesState = {
        ...rulesState,
        hasDealt: true,
        dealNumber: nextDealNumber,
        dealer,
        phase: "first-upcard-non-dealer",
        turnPhase: "must-draw",
        lastDrawnCardId: null,
        lastDrawSource: null,
        knockPlayer: null,
        knockType: "none",
        layoffCardIds: [],
        result: null,
        recap: [...rulesState.recap, handStartMsg],
      };

      const { events: dealEvents, nextIndex: afterDealIdx } =
        distributeRoundRobin(
          shuffledCardIds,
          players.map((p) => `${p}-hand`),
          10
        );
      engineEvents.push(...dealEvents);

      engineEvents.push({
        type: "move-cards",
        fromPileId: "deck",
        toPileId: "discard",
        cardIds: [shuffledCardIds[afterDealIdx]],
      });
      const nonDealer = getOtherPlayer(dealer, players);
      engineEvents.push({ type: "set-current-player", player: nonDealer });
      engineEvents.push({
        type: "set-pile-visibility",
        pileId: "deck",
        visibility: "hidden",
      });
      engineEvents.push({
        type: "set-rules-state",
        rulesState: nextRulesState,
      });

      return { valid: true, engineEvents };
    }

    if (rulesState.phase === "ended" || rulesState.matchWinner) {
      return {
        valid: false,
        reason: phrase("This hand is over."),
        engineEvents: [],
      };
    }

    const currentPlayer = state.currentPlayer;
    if (!currentPlayer || !players.includes(currentPlayer)) {
      return {
        valid: false,
        reason: phrase("That isn't possible right now."),
        engineEvents: [],
      };
    }

    if (intent.type === "action") {
      if (rulesState.phase === "first-upcard-non-dealer") {
        if (intent.action === "pass") {
          const dealer = rulesState.dealer;
          nextRulesState = { ...nextRulesState, phase: "first-upcard-dealer" };
          engineEvents.push({ type: "set-current-player", player: dealer });
        } else
          return {
            valid: false,
            reason: getPhaseGuidance(rulesState.phase, rulesState.turnPhase),
            engineEvents: [],
          };
      } else if (rulesState.phase === "first-upcard-dealer") {
        if (intent.action === "pass") {
          const nonDealer = getOtherPlayer(rulesState.dealer, players);
          nextRulesState = {
            ...nextRulesState,
            phase: "playing",
            turnPhase: "must-draw",
          };
          engineEvents.push({ type: "set-current-player", player: nonDealer });
        } else
          return {
            valid: false,
            reason: getPhaseGuidance(rulesState.phase, rulesState.turnPhase),
            engineEvents: [],
          };
      } else if (rulesState.phase === "layoff") {
        if (intent.action !== "finish") {
          return {
            valid: false,
            reason: getPhaseGuidance(rulesState.phase, rulesState.turnPhase),
            engineEvents: [],
          };
        }
        if (!rulesState.knockPlayer || rulesState.knockType !== "knock") {
          return {
            valid: false,
            reason: phrase("Cards can be laid off only after a knock."),
            engineEvents: [],
          };
        }
        const defender = getOtherPlayer(rulesState.knockPlayer, players);

        engineEvents.push({
          type: "announce",
          text: phrase("{player} has finished laying off.", {
            player: seatRef(defender),
          }),
          anchor: { type: "screen" },
        });

        for (const meldPileId of meldPileIdsForPlayer(defender)) {
          const meldCards = cardsInPile(state, meldPileId);
          if (meldCards.length === 0) continue;
          const meldError = validateMeld(meldCards);
          if (meldError) {
            return {
              valid: false,
              reason: phrase("One of your melds isn't valid. {problem}", {
                problem: meldError,
              }),
              engineEvents: [],
            };
          }
        }
        nextRulesState = finalizeHand(state, nextRulesState, engineEvents);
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

    if (intent.type === "move") {
      if (
        rulesState.phase !== "playing" &&
        rulesState.phase !== "first-upcard-non-dealer" &&
        rulesState.phase !== "first-upcard-dealer" &&
        rulesState.phase !== "layoff"
      ) {
        return {
          valid: false,
          reason: phrase("That isn't possible right now."),
          engineEvents: [],
        };
      }

      const from = intent.fromPileId;
      const to = intent.toPileId;

      const fromPile = state.piles[from];
      // Engine guarantees fromPile exists and card is in source pile
      const movedCard = fromPile.cards!.find((c) => c.id === intent.cardId)!;

      if (rulesState.phase === "layoff") {
        if (!rulesState.knockPlayer || rulesState.knockType !== "knock") {
          return {
            valid: false,
            reason: phrase("Cards can be laid off only after a knock."),
            engineEvents: [],
          };
        }
        const knocker = rulesState.knockPlayer;
        const defender = getOtherPlayer(knocker, players);
        if (currentPlayer !== defender) {
          return {
            valid: false,
            reason: phrase("Only {player} can lay off cards now.", {
              player: seatRef(defender),
            }),
            engineEvents: [],
          };
        }

        const handPileId = `${defender}-hand`;
        if (from === handPileId && isPlayerMeldPile(to, knocker)) {
          const meldCards = cardsInPile(state, to);
          const meldError = validateMeld(meldCards);
          if (meldError) {
            return {
              valid: false,
              reason: phrase("That meld isn't valid. {problem}", {
                problem: meldError,
              }),
              engineEvents: [],
            };
          }
          if (!canLayOffToMeld(movedCard, meldCards)) {
            return {
              valid: false,
              reason: phrase("That card doesn't fit that meld."),
              engineEvents: [],
            };
          }
          engineEvents.push({
            type: "move-cards",
            fromPileId: handPileId,
            toPileId: to,
            cardIds: [intent.cardId!],
          });
          nextRulesState = {
            ...nextRulesState,
            layoffCardIds: [...nextRulesState.layoffCardIds, intent.cardId!],
          };
        } else if (from === handPileId && isPlayerMeldPile(to, defender)) {
          const meldCards = cardsInPile(state, to);

          // Support both single-card and multi-card melds during layoff
          const cardIds =
            intent.cardId !== undefined ? [intent.cardId] : intent.cardIds!;

          // For multi-card melds to empty pile, validate as complete group
          if (cardIds.length >= 3 && meldCards.length === 0) {
            const movingCards = cardIds
              .map((id) => fromPile?.cards?.find((c) => c.id === id))
              .filter((c): c is SimpleCard => !!c);

            if (movingCards.length !== cardIds.length) {
              return {
                valid: false,
                reason: phrase("Those cards aren't all in your hand."),
                engineEvents: [],
              };
            }

            // Validate the group forms a valid meld
            const meldError = validateMeld(movingCards);
            if (meldError) {
              return {
                valid: false,
                reason: phrase("That meld isn't valid. {problem}", {
                  problem: meldError,
                }),
                engineEvents: [],
              };
            }

            engineEvents.push({
              type: "move-cards",
              fromPileId: handPileId,
              toPileId: to,
              cardIds: cardIds as [number, ...number[]],
            });
          } else {
            // Single card or extending existing meld
            if (movedCard && !canAddToMeld(meldCards, movedCard)) {
              return {
                valid: false,
                reason: phrase("That card doesn't fit that meld."),
                engineEvents: [],
              };
            }
            engineEvents.push({
              type: "move-cards",
              fromPileId: handPileId,
              toPileId: to,
              cardIds: [intent.cardId!],
            });
          }
        } else if (isPlayerMeldPile(from, defender) && to === handPileId) {
          // Allow rearranging melds during layoff; validity is enforced on finish.
          engineEvents.push({
            type: "move-cards",
            fromPileId: from,
            toPileId: handPileId,
            cardIds: [intent.cardId!],
          });
        } else if (
          isPlayerMeldPile(from, defender) &&
          isPlayerMeldPile(to, defender)
        ) {
          const meldCards = cardsInPile(state, to);
          if (!canAddToMeld(meldCards, movedCard!)) {
            return {
              valid: false,
              reason: phrase("That card doesn't fit that meld."),
              engineEvents: [],
            };
          }
          engineEvents.push({
            type: "move-cards",
            fromPileId: from,
            toPileId: to,
            cardIds: [intent.cardId!],
          });
        } else if (isPlayerMeldPile(from, knocker) && to === handPileId) {
          if (!rulesState.layoffCardIds.includes(intent.cardId!)) {
            return {
              valid: false,
              reason: phrase("You can take back only the cards you laid off."),
              engineEvents: [],
            };
          }
          engineEvents.push({
            type: "move-cards",
            fromPileId: from,
            toPileId: handPileId,
            cardIds: [intent.cardId!],
          });
          nextRulesState = {
            ...nextRulesState,
            layoffCardIds: nextRulesState.layoffCardIds.filter(
              (id) => id !== intent.cardId!
            ),
          };
        } else {
          return {
            valid: false,
            reason: phrase(
              "Lay off cards from your hand onto the knocker's melds, or rearrange your own melds."
            ),
            engineEvents: [],
          };
        }

        engineEvents.push({
          type: "set-rules-state",
          rulesState: nextRulesState,
        });
        return { valid: true, engineEvents };
      }

      if (rulesState.turnPhase === "must-draw") {
        if (to !== `${currentPlayer}-hand`)
          return {
            valid: false,
            reason: phrase("Draw the card into your hand."),
            engineEvents: [],
          };

        if (from === "deck") {
          if (
            rulesState.phase === "first-upcard-non-dealer" ||
            rulesState.phase === "first-upcard-dealer"
          ) {
            return {
              valid: false,
              reason: phrase("First take the upcard or pass."),
              engineEvents: [],
            };
          }
          if (!state.piles["deck"] || state.piles["deck"].size === 0)
            return {
              valid: false,
              reason: phrase("The stock is empty."),
              engineEvents: [],
            };
          engineEvents.push(...drawFromDeck(state, currentPlayer));
          nextRulesState = {
            ...nextRulesState,
            turnPhase: "must-discard",
            lastDrawSource: "deck",
            lastDrawnCardId: null, // Clear - can discard any card after drawing from deck
          };
        } else if (from === "discard") {
          const tookUpcard =
            rulesState.phase === "first-upcard-non-dealer" ||
            rulesState.phase === "first-upcard-dealer";
          if (
            rulesState.phase === "playing" &&
            rulesState.lastDrawSource === null
          )
            return {
              valid: false,
              reason: phrase(
                "You both passed on the upcard, so draw from the stock."
              ),
              engineEvents: [],
            };
          // Track which card was drawn from discard (can't discard it this turn)
          const discardPile = state.piles["discard"];
          const drawnCardId =
            discardPile?.cards?.[discardPile.cards.length - 1]?.id ?? null;
          engineEvents.push(...drawFromDiscard(state, currentPlayer));
          nextRulesState = {
            ...nextRulesState,
            phase: tookUpcard ? "playing" : nextRulesState.phase,
            turnPhase: "must-discard",
            lastDrawSource: "discard",
            lastDrawnCardId: drawnCardId,
          };
        } else
          return {
            valid: false,
            reason: phrase("Draw from the stock or the discard pile."),
            engineEvents: [],
          };
      } else {
        const handPileId = `${currentPlayer}-hand`;
        if (from === handPileId && isPlayerMeldPile(to, currentPlayer)) {
          // Support both single-card and multi-card melds
          const cardIds =
            intent.cardId !== undefined ? [intent.cardId] : intent.cardIds!;

          const hasMeldCards = meldPileIdsForPlayer(currentPlayer).some(
            (pileId) => (state.piles[pileId]?.size ?? 0) > 0
          );
          if (!hasMeldCards) {
            if ((state.piles["deck"]?.size ?? 0) <= 2) {
              return {
                valid: false,
                reason: phrase(
                  "The stock is down to two cards: discard without knocking."
                ),
                engineEvents: [],
              };
            }
            const handCards = cardsInPile(state, handPileId);
            const minDeadwood = minDeadwoodAfterDiscard(handCards);
            if (minDeadwood > MAX_KNOCK_DEADWOOD) {
              return {
                valid: false,
                reason: phrase(
                  "You can only lay down melds when you can knock."
                ),
                engineEvents: [],
              };
            }
          }

          const meldCards = cardsInPile(state, to);

          // For multi-card melds, validate as a complete group
          if (cardIds.length >= 3 && meldCards.length === 0) {
            const movingCards = cardIds
              .map((id) => fromPile?.cards?.find((c) => c.id === id))
              .filter((c): c is SimpleCard => !!c);

            if (movingCards.length !== cardIds.length) {
              return {
                valid: false,
                reason: phrase("Those cards aren't all in your hand."),
                engineEvents: [],
              };
            }

            // Validate the group forms a valid meld
            const meldError = validateMeld(movingCards);
            if (meldError) {
              return {
                valid: false,
                reason: phrase("That meld isn't valid. {problem}", {
                  problem: meldError,
                }),
                engineEvents: [],
              };
            }

            engineEvents.push({
              type: "move-cards",
              fromPileId: handPileId,
              toPileId: to,
              cardIds: cardIds as [number, ...number[]],
            });
          } else {
            // Single card or extending existing meld
            // Engine guarantees movedCard exists (validated earlier in this function)
            if (!canAddToMeld(meldCards, movedCard)) {
              return {
                valid: false,
                reason: phrase("That card doesn't fit that meld."),
                engineEvents: [],
              };
            }
            engineEvents.push({
              type: "move-cards",
              fromPileId: handPileId,
              toPileId: to,
              cardIds: [intent.cardId!],
            });
          }
        } else if (isPlayerMeldPile(from, currentPlayer) && to === handPileId) {
          // Allow rearranging melds during a turn; validity is enforced on discard.
          engineEvents.push({
            type: "move-cards",
            fromPileId: from,
            toPileId: handPileId,
            cardIds: [intent.cardId!],
          });
        } else if (
          isPlayerMeldPile(from, currentPlayer) &&
          isPlayerMeldPile(to, currentPlayer)
        ) {
          const meldCards = cardsInPile(state, to);
          if (!canAddToMeld(meldCards, movedCard!)) {
            return {
              valid: false,
              reason: phrase("That card doesn't fit that meld."),
              engineEvents: [],
            };
          }
          engineEvents.push({
            type: "move-cards",
            fromPileId: from,
            toPileId: to,
            cardIds: [intent.cardId!],
          });
        } else if (from === handPileId && to === "discard") {
          // Cannot discard the card just drawn from discard pile
          if (
            rulesState.lastDrawSource === "discard" &&
            rulesState.lastDrawnCardId !== null &&
            intent.cardId === rulesState.lastDrawnCardId
          ) {
            return {
              valid: false,
              reason: phrase(
                "You can't discard the card you just took from the discard pile."
              ),
              engineEvents: [],
            };
          }
          engineEvents.push({
            type: "move-cards",
            fromPileId: handPileId,
            toPileId: "discard",
            cardIds: [intent.cardId!],
          });

          // Store turn digest for the recap
          const turnDigest = formatTurnDigest(
            currentPlayer,
            rulesState,
            movedCard
          );

          const projected = projectPilesAfterEvents(state, engineEvents);
          const meldInfo = collectMeldInfo(projected, currentPlayer);
          // The player who draws the third-last card discards without knocking.
          if (meldInfo.meldCards.length > 0 && projected["deck"].size <= 2) {
            return {
              valid: false,
              reason: phrase(
                "The stock is down to two cards: discard without knocking."
              ),
              engineEvents: [],
            };
          }
          if (meldInfo.meldCards.length > 0) {
            if (meldInfo.invalidReason) {
              return {
                valid: false,
                reason: meldInfo.invalidReason,
                engineEvents: [],
              };
            }
            const handAfter = projected[handPileId]?.cards ?? [];
            const deadwoodTotal = handAfter.reduce(
              (sum, c) => sum + deadwoodValue(c.rank),
              0
            );
            let knockType: "knock" | "gin";
            if (deadwoodTotal === 0) {
              knockType = "gin";
            } else if (deadwoodTotal <= MAX_KNOCK_DEADWOOD) {
              knockType = "knock";
            } else {
              return {
                valid: false,
                reason: phrase(
                  "To knock, your deadwood must be {max} or less.",
                  { max: MAX_KNOCK_DEADWOOD }
                ),
                engineEvents: [],
              };
            }

            // Include turn digest in recap before knock/gin
            const baseKnockState: GinRulesState = {
              ...nextRulesState,
              knockType,
              knockPlayer: currentPlayer,
              lastDrawnCardId: null, // Reset after discard
              recap: [...rulesState.recap, turnDigest],
            };

            engineEvents.push({
              type: "announce",
              text:
                knockType === "gin"
                  ? phrase("{player} goes Gin!", {
                      player: seatRef(currentPlayer),
                    })
                  : phrase("{player} knocks!", {
                      player: seatRef(currentPlayer),
                    }),
              anchor: { type: "screen" },
            });

            if (knockType === "gin") {
              nextRulesState = finalizeHand(
                state,
                baseKnockState,
                engineEvents
              );
            } else {
              const defender = getOtherPlayer(currentPlayer, players);
              nextRulesState = {
                ...baseKnockState,
                phase: "layoff",
                layoffCardIds: [],
              };
              engineEvents.push({
                type: "set-current-player",
                player: defender,
              });
            }
          } else if (projected["deck"].size <= 2) {
            const blockedSummary = phrase(
              "Hand {n}: blocked, the stock ran out. No points scored.",
              { n: rulesState.dealNumber }
            );
            nextRulesState = {
              ...nextRulesState,
              knockType: "blocked",
              lastDrawnCardId: null, // Reset after discard
              layoffCardIds: [],
              recap: [blockedSummary], // Collapse recap to hand summary
            };
            nextRulesState.result = phrase(
              "Hand {n} result: blocked, the stock ran out. No points scored.",
              { n: rulesState.dealNumber }
            );
            nextRulesState = {
              ...nextRulesState,
              phase: "ended",
              hasDealt: false,
            };
            engineEvents.push({ type: "set-current-player", player: null });
          } else {
            // Normal turn - append turn digest to recap
            nextRulesState = {
              ...nextRulesState,
              turnPhase: "must-draw",
              lastDrawnCardId: null, // Reset for next turn
              recap: [...rulesState.recap, turnDigest],
            };
            engineEvents.push({
              type: "set-current-player",
              player: getOtherPlayer(currentPlayer, players),
            });
          }
        } else {
          return {
            valid: false,
            reason: phrase(
              "Discard a card from your hand to end your turn, or rearrange your melds."
            ),
            engineEvents: [],
          };
        }
      }

      engineEvents.push({
        type: "set-rules-state",
        rulesState: nextRulesState,
      });
      return { valid: true, engineEvents };
    }

    return {
      valid: false,
      reason: getPhaseGuidance(rulesState.phase, rulesState.turnPhase),
      engineEvents: [],
    };
  },
};

export const ginPlugin: GamePlugin = {
  id: "gin-rummy",
  ruleModule: ginRules,
  validationHints: {
    sharedPileIds: ["deck", "discard"],
    isPileAlwaysVisibleToRules: (pileId) =>
      pileId.endsWith("-hand") || pileId.includes("-meld-"),
  },
};

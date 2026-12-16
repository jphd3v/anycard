import { wildCardRule, type SimpleCard } from "../util/melds.js";
import type {
  GameRuleModule,
  GamePlugin,
  AiSupport,
  ValidationHints,
} from "../interface.js";
import type {
  ValidationState,
  ValidationPileSummary,
} from "../../validation-state.js";
import type {
  ActionGrid,
  ClientIntent,
  Scoreboard,
} from "../../../../shared/schemas.js";
import type {
  EngineEvent,
  ValidationResult,
} from "../../../../shared/validation.js";
import { formatCard } from "../../util/card-notation.js";
import { stringToSeed } from "../../util/random.js";
import { projectPilesAfterEvents, type ProjectedPiles } from "../util/piles.js";
import {
  gatherAllCards,
  shuffleAllCards,
  distributeRoundRobin,
} from "../util/dealing.js";
import { points, seatNotes } from "../util/seat-status.js";
import { cardsOf, standingFromLead } from "../util/standing.js";
import {
  english,
  isPhrase,
  phrase,
  seatRef,
  type Text,
} from "../../../../shared/phrase.js";

type Team = "A" | "B";
type Phase = "setup" | "playing" | "ended";
type TurnPhase = "must-draw" | "meld-or-discard";

/** Returns a user-friendly explanation of what moves are allowed in the current turn phase. */
function getTurnPhaseGuidance(turnPhase: TurnPhase): Text {
  switch (turnPhase) {
    case "must-draw":
      return phrase(
        "Start your turn: draw from the stock or take the discard pile."
      );
    case "meld-or-discard":
      return phrase(
        "Meld cards onto your team's melds if you like, then discard a card to end your turn."
      );
  }
}

const PLAYERS = ["S", "W", "N", "E"] as const;
const MELD_RANKS = [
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
] as const;

/** Set when a turn the seat melded in ends, so it covers earlier turns only. */
interface MeldHistoryEntry {
  hasMeldedEver: boolean;
}

interface CanastaRulesState {
  phase: Phase;
  hasDealt: boolean;
  dealNumber: number;
  dealerIndex: number;
  players: string[];
  turnPhase: TurnPhase;
  turnStartTeamHadMeld: Record<Team, boolean>;
  tookDiscardThisTurn: boolean;
  pickedUpFromDiscardCardIds: number[];
  cardsPlayedToMeldsThisTurn: number[];
  /** The top discard and the hand cards that took the pile with it. */
  pileTakeMeldCardIds: number[];
  meldHistory: Record<string, MeldHistoryEntry>;
  gameScore: Record<Team, number>;
  lastHandScore: Record<Team, number>;
  result: Text | null;
  recap: Text[]; // Turn-by-turn summaries; the game log shows them
}

function teamFor(playerId: string): Team {
  return playerId === "S" || playerId === "N" ? "A" : "B";
}

/**
 * The event that ends the match once a side reaches 5000, or null while it
 * goes on. Level scores are a tie, not a win.
 */
function matchEndEvent(gameScore: Record<Team, number>): EngineEvent | null {
  if (gameScore.A < 5000 && gameScore.B < 5000) return null;
  if (gameScore.A === gameScore.B) {
    return { type: "set-winner", winner: null, outcome: { kind: "tie" } };
  }
  return {
    type: "set-winner",
    winner: gameScore.A > gameScore.B ? "Team A (S & N)" : "Team B (W & E)",
  };
}

function nextPlayerClockwise(current: string): string {
  const idx = PLAYERS.indexOf(current as (typeof PLAYERS)[number]);
  if (idx === -1) return "S";
  return PLAYERS[(idx + 1) % PLAYERS.length];
}

function readTeamNumber(obj: unknown, key: Team, fallback: number): number {
  if (!obj || typeof obj !== "object") return fallback;
  const val = (obj as Record<string, unknown>)[key];
  return typeof val === "number" ? val : fallback;
}

function readTeamBoolean(obj: unknown, key: Team, fallback: boolean): boolean {
  if (!obj || typeof obj !== "object") return fallback;
  const val = (obj as Record<string, unknown>)[key];
  return typeof val === "boolean" ? val : fallback;
}

function getRulesState(raw: unknown): CanastaRulesState {
  const base: CanastaRulesState = {
    phase: "setup",
    hasDealt: false,
    dealNumber: 0,
    dealerIndex: 0,
    players: [...PLAYERS],
    turnPhase: "must-draw",
    turnStartTeamHadMeld: { A: false, B: false },
    tookDiscardThisTurn: false,
    pickedUpFromDiscardCardIds: [],
    cardsPlayedToMeldsThisTurn: [],
    pileTakeMeldCardIds: [],
    meldHistory: {},
    gameScore: { A: 0, B: 0 },
    lastHandScore: { A: 0, B: 0 },
    result: null,
    recap: [],
  };

  if (!raw || typeof raw !== "object") return base;
  const obj = raw as Partial<CanastaRulesState>;

  const meldHistory: Record<string, MeldHistoryEntry> = {};
  const rawHistory = obj.meldHistory;
  if (rawHistory && typeof rawHistory === "object") {
    for (const [playerId, entry] of Object.entries(
      rawHistory as Record<string, unknown>
    )) {
      if (!entry || typeof entry !== "object") continue;
      const e = entry as Record<string, unknown>;
      meldHistory[playerId] = {
        hasMeldedEver:
          typeof e.hasMeldedEver === "boolean" ? e.hasMeldedEver : false,
      };
    }
  }

  return {
    ...base,
    ...obj,
    players:
      Array.isArray(obj.players) && obj.players.length === 4
        ? obj.players
        : base.players,
    gameScore: {
      A: readTeamNumber(obj.gameScore, "A", base.gameScore.A),
      B: readTeamNumber(obj.gameScore, "B", base.gameScore.B),
    },
    lastHandScore: {
      A: readTeamNumber(obj.lastHandScore, "A", base.lastHandScore.A),
      B: readTeamNumber(obj.lastHandScore, "B", base.lastHandScore.B),
    },
    result: obj.result ?? base.result,
    turnStartTeamHadMeld: {
      A: readTeamBoolean(
        obj.turnStartTeamHadMeld,
        "A",
        base.turnStartTeamHadMeld.A
      ),
      B: readTeamBoolean(
        obj.turnStartTeamHadMeld,
        "B",
        base.turnStartTeamHadMeld.B
      ),
    },
    meldHistory,
    pickedUpFromDiscardCardIds: Array.isArray(obj.pickedUpFromDiscardCardIds)
      ? obj.pickedUpFromDiscardCardIds.filter(
          (n): n is number => typeof n === "number"
        )
      : [],
    cardsPlayedToMeldsThisTurn: Array.isArray(obj.cardsPlayedToMeldsThisTurn)
      ? obj.cardsPlayedToMeldsThisTurn.filter(
          (n): n is number => typeof n === "number"
        )
      : [],
    pileTakeMeldCardIds: Array.isArray(obj.pileTakeMeldCardIds)
      ? obj.pileTakeMeldCardIds.filter(
          (n): n is number => typeof n === "number"
        )
      : [],
    recap: Array.isArray(obj.recap)
      ? obj.recap.filter((s): s is Text => typeof s === "string" || isPhrase(s))
      : base.recap,
  };
}

/**
 * The turn's line in the recap. A turn that goes out is not kept: the hand's
 * summary replaces the recap then.
 */
function formatTurnDigest(
  playerId: string,
  rulesState: CanastaRulesState,
  discarded: SimpleCard
): Text {
  const params = {
    player: playerId,
    card: formatCard(discarded.rank, discarded.suit),
    n: rulesState.cardsPlayedToMeldsThisTurn.length,
  };
  if (rulesState.tookDiscardThisTurn) {
    if (params.n === 0) {
      return phrase(
        "{player} took the discard pile and discarded {card}.",
        params
      );
    }
    return params.n === 1
      ? phrase(
          "{player} took the discard pile, melded {n} card and discarded {card}.",
          params
        )
      : phrase(
          "{player} took the discard pile, melded {n} cards and discarded {card}.",
          params
        );
  }
  if (params.n === 0) {
    return phrase("{player} drew from the stock and discarded {card}.", params);
  }
  return params.n === 1
    ? phrase(
        "{player} drew from the stock, melded {n} card and discarded {card}.",
        params
      )
    : phrase(
        "{player} drew from the stock, melded {n} cards and discarded {card}.",
        params
      );
}

function pileCards(pile: ValidationPileSummary | null): SimpleCard[] {
  return (
    pile?.cards?.map((c) => ({ id: c.id, rank: c.rank, suit: c.suit })) ?? []
  );
}

function topCard(pile: ValidationPileSummary | null): SimpleCard | null {
  if (!pile?.cards || pile.cards.length === 0) return null;
  const c = pile.cards[pile.cards.length - 1];
  return { id: c.id, rank: c.rank, suit: c.suit };
}

function isRedThree(card: SimpleCard): boolean {
  return (
    card.rank === "3" && (card.suit === "hearts" || card.suit === "diamonds")
  );
}

function isBlackThree(card: SimpleCard): boolean {
  return card.rank === "3" && (card.suit === "clubs" || card.suit === "spades");
}

const isWild = wildCardRule("all");

function isNaturalMeldRank(rank: string): boolean {
  return (MELD_RANKS as readonly string[]).includes(rank);
}

function cardPointValue(card: SimpleCard): number {
  if (card.rank === "JOKER") return 50;
  if (card.rank === "A" || card.rank === "2") return 20;
  if (["K", "Q", "J", "10", "9", "8"].includes(card.rank)) return 10;
  if (["7", "6", "5", "4"].includes(card.rank)) return 5;
  if (card.rank === "3") return isBlackThree(card) ? 5 : 0;
  return 0;
}

function initialMeldMinForScore(score: number): number {
  if (score < 0) return 15;
  if (score <= 1495) return 50;
  if (score <= 2995) return 90;
  return 120;
}

function initialMeldShort(
  rulesState: CanastaRulesState,
  playerId: string
): Text {
  return phrase("Your team's first meld must be worth at least {min} points.", {
    min: initialMeldMinForScore(rulesState.gameScore[teamFor(playerId)] ?? 0),
  });
}

function meldPileId(team: Team, rank: string): string {
  return `${team}-meld-${rank}`;
}

function allMeldPileIdsForTeam(team: Team): string[] {
  return (MELD_RANKS as readonly string[]).map((r) => meldPileId(team, r));
}

function teamHasAnyMeld(state: ValidationState, team: Team): boolean {
  return allMeldPileIdsForTeam(team).some(
    (id) => (state.piles[id]?.size ?? 0) > 0
  );
}

function teamHasCanasta(state: ValidationState, team: Team): boolean {
  return allMeldPileIdsForTeam(team).some(
    (id) => (state.piles[id]?.size ?? 0) >= 7
  );
}

function isDiscardFrozen(state: ValidationState): boolean {
  const discard = pileCards(state.piles["discard"]);
  return discard.some((c) => isWild(c) || isRedThree(c));
}

function computeCardVisuals(
  state: ValidationState
): Record<number, { rotationDeg?: number }> {
  const visuals: Record<number, { rotationDeg?: number }> = {};

  // Discard freeze marker: any wild card in the discard pile is placed sideways.
  for (const c of pileCards(state.piles["discard"])) {
    if (isWild(c) || isRedThree(c)) {
      visuals[c.id] = { rotationDeg: 90 };
    }
  }

  return visuals;
}

function buildActions(
  state: ValidationState,
  rulesState: CanastaRulesState
): ActionGrid {
  const isOver = !!state.winner || rulesState.phase === "ended";
  const isSetup = !rulesState.hasDealt || rulesState.phase === "setup";
  const current = state.currentPlayer;

  const cells: ActionGrid["cells"] = [];

  if (isSetup || isOver) {
    return { rows: 0, cols: 0, cells: [] };
  }

  const deckEmpty = (state.piles["deck"]?.size ?? 0) === 0;

  if (rulesState.turnPhase === "must-draw") {
    if (deckEmpty) {
      cells.push({
        row: 0,
        col: 1,
        id: "end-hand-empty-stock",
        label: phrase("End hand (no stock)"),
        enabled: !!current,
      });
      return { rows: 1, cols: 2, cells };
    }
    return { rows: 0, cols: 0, cells: [] };
  }

  // meld-or-discard
  const hand = current ? pileCards(state.piles[`${current}-hand`]) : [];
  const canGoOut =
    !!current &&
    hand.length === 0 &&
    !!current &&
    teamHasCanasta(state, teamFor(current));
  cells.push({
    row: 0,
    col: 0,
    id: "go-out",
    label: phrase("Go out (no discard)"),
    enabled: canGoOut,
  });

  return { rows: 1, cols: 1, cells };
}

function buildScoreboard(
  state: ValidationState,
  rulesState: CanastaRulesState
): Scoreboard {
  const aScore = rulesState.gameScore.A ?? 0;
  const bScore = rulesState.gameScore.B ?? 0;

  const discardTop = topCard(state.piles["discard"]);
  const deckSize = state.piles["deck"]?.size ?? 0;
  const discardSize = state.piles["discard"]?.size ?? 0;

  const teamAHasMeld = teamHasAnyMeld(state, "A");
  const teamBHasMeld = teamHasAnyMeld(state, "B");
  const teamAHasCanasta = teamHasCanasta(state, "A");
  const teamBHasCanasta = teamHasCanasta(state, "B");

  const rows = 7;
  const cols = 4;
  const melded = (team: Team, yes: boolean): Text =>
    yes
      ? phrase("{team} melded: yes", { team })
      : phrase("{team} melded: no", { team });
  const canasta = (team: Team, yes: boolean): Text =>
    yes
      ? phrase("{team} canasta: yes", { team })
      : phrase("{team} canasta: no", { team });
  const partners = (a: string, b: string): Text =>
    phrase("{a} & {b}", { a: seatRef(a), b: seatRef(b) });
  const cells: Scoreboard["cells"] = [
    { row: 0, col: 0, text: phrase("Team"), role: "header", align: "left" },
    {
      row: 0,
      col: 1,
      text: phrase("Players"),
      role: "header",
      align: "left",
    },
    { row: 0, col: 2, text: phrase("Hand"), role: "header", align: "right" },
    { row: 0, col: 3, text: phrase("Total"), role: "header", align: "right" },

    { row: 1, col: 0, text: "A", role: "header", align: "left" },
    { row: 1, col: 1, text: partners("S", "N"), align: "left" },
    {
      row: 1,
      col: 2,
      text: String(rulesState.lastHandScore.A ?? 0),
      align: "right",
    },
    { row: 1, col: 3, text: String(aScore), role: "total", align: "right" },

    { row: 2, col: 0, text: "B", role: "header", align: "left" },
    { row: 2, col: 1, text: partners("W", "E"), align: "left" },
    {
      row: 2,
      col: 2,
      text: String(rulesState.lastHandScore.B ?? 0),
      align: "right",
    },
    { row: 2, col: 3, text: String(bScore), role: "total", align: "right" },

    {
      row: 3,
      col: 0,
      text: phrase("Deal: {n}", { n: rulesState.dealNumber }),
      align: "left",
    },
    {
      row: 3,
      col: 1,
      text: phrase("Dealer: {player}", {
        player: seatRef(PLAYERS[rulesState.dealerIndex % 4]),
      }),
      align: "left",
    },
    {
      row: 3,
      col: 2,
      text: phrase("Turn: {player}", {
        player: state.currentPlayer ? seatRef(state.currentPlayer) : "-",
      }),
      align: "left",
    },
    {
      row: 3,
      col: 3,
      text:
        rulesState.turnPhase === "must-draw"
          ? phrase("Phase: draw")
          : phrase("Phase: meld"),
      align: "left",
    },

    {
      row: 4,
      col: 0,
      text: phrase("Stock: {n}", { n: deckSize }),
      align: "left",
    },
    {
      row: 4,
      col: 1,
      text: phrase("Discard: {n}", { n: discardSize }),
      align: "left",
    },
    {
      row: 4,
      col: 2,
      text: phrase("Top: {card}", {
        card: discardTop ? formatCard(discardTop.rank, discardTop.suit) : "-",
      }),
      align: "left",
    },
    {
      row: 4,
      col: 3,
      text: isDiscardFrozen(state)
        ? phrase("Frozen: yes")
        : phrase("Frozen: no"),
      align: "left",
    },

    {
      row: 5,
      col: 0,
      text: melded("A", teamAHasMeld),
      align: "left",
    },
    {
      row: 5,
      col: 1,
      text: canasta("A", teamAHasCanasta),
      align: "left",
    },
    {
      row: 5,
      col: 2,
      text: melded("B", teamBHasMeld),
      align: "left",
    },
    {
      row: 5,
      col: 3,
      text: canasta("B", teamBHasCanasta),
      align: "left",
    },

    {
      row: 6,
      col: 0,
      text: phrase("Goal: {n}", { n: 5000 }),
      align: "left",
    },
    { row: 6, col: 1, text: "", align: "left" },
    { row: 6, col: 2, text: "", align: "left" },
    { row: 6, col: 3, text: "", align: "left" },
  ];

  return {
    id: "canasta-main",
    title: phrase("Canasta"),
    rows,
    cols,
    cells,
  };
}

/**
 * Lays out the seat's red threes, each replaced from the stock. True when a
 * red three found the stock empty: it was the last card, and play ends.
 */
function moveRedThreesOut(
  state: ValidationState,
  playerId: string,
  engineEvents: EngineEvent[]
): boolean {
  // Use projected piles so we can iterate replacement draws.
  // This is deterministic because deck order is already fixed.
  while (true) {
    const projected = projectPilesAfterEvents(state, engineEvents);
    const hand = projected[`${playerId}-hand`]?.cards ?? [];
    const firstRed3 = hand.find(isRedThree);
    if (!firstRed3) break;

    engineEvents.push({
      type: "move-cards",
      fromPileId: `${playerId}-hand`,
      toPileId: `${teamFor(playerId)}-red3`,
      cardIds: [firstRed3.id],
    });

    const deck = projected["deck"]?.cards ?? [];
    if (deck.length === 0) {
      return true;
    }
    const replacement = deck[deck.length - 1];
    engineEvents.push({
      type: "move-cards",
      fromPileId: "deck",
      toPileId: `${playerId}-hand`,
      cardIds: [replacement.id],
    });
  }
  return false;
}

function ensureInitialDiscardTopIsLegal(
  state: ValidationState,
  engineEvents: EngineEvent[]
): void {
  // Continue flipping until discard top is not wild and not red three.
  while (true) {
    const projected = projectPilesAfterEvents(state, engineEvents);
    const discard = projected["discard"]?.cards ?? [];
    const deck = projected["deck"]?.cards ?? [];
    const top = discard.length ? discard[discard.length - 1] : null;
    if (!top) break;
    if (!isWild(top) && !isRedThree(top)) break;
    if (deck.length === 0) break;

    const next = deck[deck.length - 1];
    engineEvents.push({
      type: "move-cards",
      fromPileId: "deck",
      toPileId: "discard",
      cardIds: [next.id],
    });
  }
}

function validateMeldPileContents(
  cards: SimpleCard[],
  rank: string,
  checkMinimums: boolean = true
): Text | null {
  if (!isNaturalMeldRank(rank))
    return phrase("Melds are made of 4s up to aces.");
  for (const c of cards) {
    if (c.rank === "3") return phrase("Threes can't go in an ordinary meld.");
    if (isWild(c)) continue;
    if (c.rank !== rank)
      return phrase("{card} doesn't belong in the meld of {rank}s.", {
        card: formatCard(c.rank, c.suit),
        rank,
      });
  }

  const wildCount = cards.filter(isWild).length;
  const naturalCount = cards.length - wildCount;

  if (checkMinimums) {
    if (cards.length > 0 && naturalCount < 2)
      return phrase("A meld needs at least two natural cards (it has {n}).", {
        n: naturalCount,
      });
    if (cards.length > 0 && naturalCount === 0)
      return phrase("A meld can't be made of wild cards only.");
  }
  if (wildCount > 3) return phrase("A meld can hold at most three wild cards.");

  return null;
}

function canStartOrExtendMeld(
  state: ValidationState,
  playerId: string,
  targetPileId: string,
  moving: SimpleCard
): Text | null {
  const meldIndex = targetPileId.indexOf("-meld-");
  const targetRank =
    meldIndex >= 0 ? targetPileId.slice(meldIndex + "-meld-".length) : "";
  const targetPile = pileCards(state.piles[targetPileId] ?? null);
  const targetNaturals = targetPile.filter(
    (c) => !isWild(c) && c.rank === targetRank
  ).length;
  const movingIsNatural = !isWild(moving) && moving.rank === targetRank;

  const hand = pileCards(state.piles[`${playerId}-hand`] ?? null);
  const remainingNaturals = hand.filter(
    (c) => c.id !== moving.id && !isWild(c) && c.rank === targetRank
  ).length;
  const totalNaturalsAvailable =
    targetNaturals + (movingIsNatural ? 1 : 0) + remainingNaturals;

  if (targetPile.length === 0) {
    if (!movingIsNatural) {
      return phrase(
        "A meld can't start with a wild card. Lay two natural cards first."
      );
    }
    if (totalNaturalsAvailable < 2) {
      return phrase("You need two natural {rank}s to start a meld.", {
        rank: targetRank,
      });
    }
  } else if (!movingIsNatural && targetNaturals < 2) {
    return phrase(
      "Wild cards can only be added after at least two natural cards are in the meld."
    );
  }

  return null;
}

function canGoOutWithoutInitialMeldMinimum(
  state: ValidationState,
  rulesState: CanastaRulesState,
  playerId: string,
  movingCard: SimpleCard | null
): boolean {
  if (rulesState.turnPhase !== "meld-or-discard") return false;
  if (rulesState.tookDiscardThisTurn) return false;

  const team = teamFor(playerId);
  const hadMeldBefore = rulesState.turnStartTeamHadMeld?.[team] ?? false;
  if (hadMeldBefore) return false;

  const hand = pileCards(state.piles[`${playerId}-hand`] ?? null);
  const cards =
    movingCard && !hand.some((c) => c.id === movingCard.id)
      ? [...hand, movingCard]
      : hand;

  if (cards.some(isRedThree)) return false;

  const discardOptions = [null, ...cards];
  for (const discard of discardOptions) {
    const remaining = discard
      ? cards.filter((c) => c.id !== discard.id)
      : cards;

    const black3Count = remaining.filter(isBlackThree).length;
    if (!(black3Count === 0 || black3Count === 3 || black3Count === 4)) {
      continue;
    }

    let wildCount = 0;
    const naturalsByRank: Record<string, number> = {};
    for (const c of remaining) {
      if (isBlackThree(c)) continue;
      if (isWild(c)) {
        wildCount += 1;
        continue;
      }
      if (!isNaturalMeldRank(c.rank)) return false;
      naturalsByRank[c.rank] = (naturalsByRank[c.rank] ?? 0) + 1;
    }

    const entries = Object.entries(naturalsByRank);
    if (entries.length === 0) continue;
    if (entries.some(([, count]) => count === 1)) continue;

    const maxWildCapacity = entries.length * 3;
    if (wildCount > maxWildCapacity) continue;

    const rankCounts = entries.map(([, count]) => count);
    const dfs = (
      idx: number,
      remainingWilds: number,
      hasCanasta: boolean
    ): boolean => {
      if (idx >= rankCounts.length) {
        return remainingWilds === 0 && hasCanasta;
      }
      const naturals = rankCounts[idx];
      const minWild = Math.max(0, 3 - naturals);
      const maxWild = Math.min(3, remainingWilds);
      if (minWild > maxWild) return false;

      for (let w = minWild; w <= maxWild; w += 1) {
        const canastaNow = hasCanasta || naturals + w >= 7;
        if (dfs(idx + 1, remainingWilds - w, canastaNow)) return true;
      }
      return false;
    };

    if (dfs(0, wildCount, false)) return true;
  }

  return false;
}

function canMeetInitialMeldMinimum(
  state: ValidationState,
  rulesState: CanastaRulesState,
  playerId: string,
  movingCard: SimpleCard | null,
  movingCardMustMeld = false
): boolean {
  const team = teamFor(playerId);
  const hadMeldBefore = rulesState.turnStartTeamHadMeld?.[team] ?? false;
  if (hadMeldBefore) return true;

  const hasMeldNow = allMeldPileIdsForTeam(team).some(
    (id) => (state.piles[id]?.size ?? 0) >= 3
  );
  if (hasMeldNow) return true;

  const min = initialMeldMinForScore(rulesState.gameScore[team] ?? 0);
  // The team had no meld when the turn began, so every card on its meld
  // piles was laid this turn and still counts towards the first meld.
  const laid = allMeldPileIdsForTeam(team).flatMap((id) =>
    pileCards(state.piles[id] ?? null)
  );
  const hand = pileCards(state.piles[`${playerId}-hand`] ?? null);
  const held = [...hand, ...laid];
  const cards =
    movingCard && !held.some((c) => c.id === movingCard.id)
      ? [...held, movingCard]
      : held;

  const best = bestFirstMeldPoints(
    cards,
    movingCardMustMeld ? movingCard : null
  );
  if (best !== null && best >= min) return true;

  return canGoOutWithoutInitialMeldMinimum(
    state,
    rulesState,
    playerId,
    movingCard
  );
}

/**
 * The most points `cards` can lay down as melds (each with two or more
 * naturals of a rank, at most three wild cards and three or more cards), with
 * `mustMeld`'s rank among them when given; null when no such meld exists.
 */
function bestFirstMeldPoints(
  cards: SimpleCard[],
  mustMeld: SimpleCard | null
): number | null {
  const wildPoints = cards
    .filter(isWild)
    .map(cardPointValue)
    .sort((x, y) => y - x);
  const byRank = new Map<string, number[]>();
  for (const c of cards) {
    if (isWild(c) || !isNaturalMeldRank(c.rank)) continue;
    byRank.set(c.rank, [...(byRank.get(c.rank) ?? []), cardPointValue(c)]);
  }
  const sum = (values: number[]) => values.reduce((t, v) => t + v, 0);
  const mustRank =
    mustMeld && !isWild(mustMeld) && isNaturalMeldRank(mustMeld.rank)
      ? mustMeld.rank
      : null;

  // Ranks with three naturals meld alone; a pair needs one wild card.
  let fullPoints = 0;
  let fullMelds = 0;
  const pairs: { rank: string; points: number }[] = [];
  for (const [rank, values] of byRank) {
    if (values.length >= 3) {
      fullPoints += sum(values);
      fullMelds += 1;
    } else if (values.length === 2) {
      pairs.push({ rank, points: sum(values) });
    }
  }
  pairs.sort((x, y) => y.points - x.points);
  const mustPair = pairs.find((pair) => pair.rank === mustRank);
  if (mustRank && (byRank.get(mustRank)?.length ?? 0) < 3 && !mustPair) {
    return null;
  }
  const otherPairs = pairs.filter((pair) => pair !== mustPair);

  let best: number | null = null;
  const forced = mustPair ? 1 : 0;
  for (
    let k = 0;
    k + forced <= Math.min(pairs.length, wildPoints.length);
    k++
  ) {
    const melds = fullMelds + forced + k;
    if (melds === 0) continue;
    const wildsUsed = Math.min(wildPoints.length, 3 * melds);
    const points =
      fullPoints +
      (mustPair?.points ?? 0) +
      sum(otherPairs.slice(0, k).map((pair) => pair.points)) +
      sum(wildPoints.slice(0, wildsUsed));
    if (best === null || points > best) best = points;
  }
  return best;
}

function sumMeldCardValues(
  state: ValidationState,
  team: Team,
  excludeCardIds: Set<number>
): number {
  let total = 0;
  for (const rank of MELD_RANKS) {
    const pileId = meldPileId(team, rank);
    for (const c of pileCards(state.piles[pileId] ?? null)) {
      if (excludeCardIds.has(c.id)) continue;
      total += cardPointValue(c);
    }
  }
  // Black-threes-out pile counts as melded cards (only allowed on last turn).
  for (const c of pileCards(state.piles[`${team}-black3-out`] ?? null)) {
    if (excludeCardIds.has(c.id)) continue;
    total += cardPointValue(c);
  }
  return total;
}

function computeHandScore(
  state: ValidationState,
  wentOutTeam: Team | null,
  concealedOutTeam: Team | null
): Record<Team, number> {
  const totals: Record<Team, number> = { A: 0, B: 0 };

  for (const team of ["A", "B"] as const) {
    // bonuses
    if (wentOutTeam === team) {
      totals[team] += concealedOutTeam === team ? 200 : 100;
    }

    for (const rank of MELD_RANKS) {
      const cards = pileCards(state.piles[meldPileId(team, rank)] ?? null);
      if (cards.length >= 7) {
        const wild = cards.some(isWild);
        totals[team] += wild ? 300 : 500;
      }
    }

    // red threes
    const red3Count = state.piles[`${team}-red3`]?.size ?? 0;
    const hasMeld = teamHasAnyMeld(state, team);
    if (red3Count > 0) {
      const base = hasMeld ? 100 : -100;
      totals[team] += red3Count * base;
      if (red3Count === 4) {
        totals[team] += hasMeld ? 400 : -400;
      }
    }

    // melded card values (excluding red threes)
    for (const rank of MELD_RANKS) {
      for (const c of pileCards(state.piles[meldPileId(team, rank)] ?? null)) {
        totals[team] += cardPointValue(c);
      }
    }
    for (const c of pileCards(state.piles[`${team}-black3-out`] ?? null)) {
      totals[team] += cardPointValue(c);
    }
  }

  // subtract remaining hand cards
  for (const pid of PLAYERS) {
    const team = teamFor(pid);
    for (const c of pileCards(state.piles[`${pid}-hand`] ?? null)) {
      totals[team] -= cardPointValue(c);
    }
  }

  return totals;
}

function checkBoardValidity(
  state: ValidationState,
  team: Team,
  rulesState: CanastaRulesState,
  currentPlayerId: string | null
): Text | null {
  // Validate meld pile invariants at end of turn.
  for (const rank of MELD_RANKS) {
    const pileId = meldPileId(team, rank);
    const pile = state.piles[pileId];
    const cards = pileCards(pile ?? null);

    const err = validateMeldPileContents(cards, rank, true); // strict check
    if (err) return err;

    if (cards.length > 0 && cards.length < 3) {
      return phrase(
        "Every meld needs at least three cards before you discard."
      );
    }
  }

  const black3Out = pileCards(state.piles[`${team}-black3-out`] ?? null);
  if (black3Out.length > 0) {
    if (!(black3Out.length === 3 || black3Out.length === 4)) {
      return phrase(
        "Black threes are melded three or four together, and only when going out."
      );
    }
    if (!black3Out.every(isBlackThree)) {
      return phrase("Black threes can't be melded with wild cards.");
    }
  }

  // Initial meld minimum check
  const hadMeldBefore = rulesState.turnStartTeamHadMeld?.[team] ?? false;
  const hasMeldAfter = allMeldPileIdsForTeam(team).some(
    (id) => (state.piles[id]?.size ?? 0) >= 3
  );

  if (!hadMeldBefore && hasMeldAfter) {
    const canSkipInitialMinimum =
      !!currentPlayerId &&
      (state.piles[`${currentPlayerId}-hand`]?.size ?? 0) === 0 &&
      teamHasCanasta(state, team) &&
      !rulesState.tookDiscardThisTurn;
    if (!canSkipInitialMinimum) {
      const min = initialMeldMinForScore(rulesState.gameScore[team] ?? 0);
      const exclude = new Set<number>(
        rulesState.tookDiscardThisTurn
          ? (rulesState.pickedUpFromDiscardCardIds ?? [])
          : []
      );
      const value = sumMeldCardValues(state, team, exclude);
      if (value < min) {
        return phrase(
          "Initial meld: your team needs {min} points, and has {value}.",
          { min, value }
        );
      }
    }
  }

  return null;
}

type CommitOutlook = {
  openingMeldPointsNeeded: number;
  openingMeldPointsIfCommitNow: number;
  openingMeldSatisfiedIfCommitNow: boolean;
  canCommitNow: boolean;
  rejectReasons: string[];
  canGoOutIfCommitNow: boolean;
  hasCanasta: boolean;
  handSize: number;
  mustKeepCardsInHandMin: number;
};

function computeCommitOutlook(
  state: ValidationState,
  rulesState: CanastaRulesState,
  currentPlayerId: string | null
): CommitOutlook {
  const team = currentPlayerId ? teamFor(currentPlayerId) : null;
  const hasCanasta = !!team && teamHasCanasta(state, team);
  const openingMeldPointsNeeded = team
    ? initialMeldMinForScore(rulesState.gameScore[team] ?? 0)
    : 0;

  let openingMeldPointsIfCommitNow = 0;
  let openingMeldSatisfiedIfCommitNow = false;

  if (team) {
    const hadMeldBefore = rulesState.turnStartTeamHadMeld?.[team] ?? false;
    const hasMeldNow = allMeldPileIdsForTeam(team).some(
      (id) => (state.piles[id]?.size ?? 0) >= 3
    );

    const exclude = new Set<number>(
      rulesState.tookDiscardThisTurn
        ? (rulesState.pickedUpFromDiscardCardIds ?? [])
        : []
    );
    const initialMeldPointsCurrent = sumMeldCardValues(state, team, exclude);

    if (hadMeldBefore) {
      openingMeldPointsIfCommitNow = openingMeldPointsNeeded;
      openingMeldSatisfiedIfCommitNow = true;
    } else {
      openingMeldPointsIfCommitNow = initialMeldPointsCurrent;
      openingMeldSatisfiedIfCommitNow =
        hasMeldNow && openingMeldPointsIfCommitNow >= openingMeldPointsNeeded;
    }
  }

  const handSize = currentPlayerId
    ? (state.piles[`${currentPlayerId}-hand`]?.size ?? 0)
    : 0;
  const canGoOutIfCommitNow = hasCanasta && handSize === 0;
  const mustKeepCardsInHandMin = hasCanasta ? 0 : 1;

  const boardErrorText = team
    ? checkBoardValidity(state, team, rulesState, currentPlayerId)
    : "No team";
  // Classified by its English words: "three", "Initial", "canasta".
  const boardError = boardErrorText ? english(boardErrorText) : null;
  const rejectReasons: string[] = [];
  if (rulesState.turnPhase === "meld-or-discard") {
    if (boardError) {
      if (boardError.includes("three")) rejectReasons.push("MELD_TOO_SMALL");
      if (boardError.includes("Initial"))
        rejectReasons.push("INITIAL_MELD_TOO_LOW");
      if (boardError.includes("canasta"))
        rejectReasons.push("NO_CANASTA_CANNOT_GO_OUT");
      if (rejectReasons.length === 0) rejectReasons.push("INVALID_BOARD_STATE");
    }
    if (handSize === 0 && !hasCanasta) {
      rejectReasons.push("HAND_EMPTY_BUT_NO_CANASTA");
    }
  }
  const canCommitNow =
    rulesState.turnPhase === "meld-or-discard" && rejectReasons.length === 0;

  return {
    openingMeldPointsNeeded,
    openingMeldPointsIfCommitNow,
    openingMeldSatisfiedIfCommitNow,
    canCommitNow,
    rejectReasons,
    canGoOutIfCommitNow,
    hasCanasta,
    handSize,
    mustKeepCardsInHandMin,
  };
}

function recomputeDerived(
  state: ValidationState,
  rulesState: CanastaRulesState,
  engineEvents: EngineEvent[]
): void {
  const projectedPiles = projectPilesAfterEvents(state, engineEvents);
  const projectedState: ValidationState = {
    ...state,
    piles: (() => {
      const next: Record<string, ValidationPileSummary> = { ...state.piles };
      for (const [pileId, pile] of Object.entries(projectedPiles)) {
        const base = state.piles[pileId] ?? {
          id: pileId,
          ownerId: null,
          size: 0,
        };
        next[pileId] = {
          ...base,
          size: pile.size,
          cards: (pile.cards ?? []).map((c) => ({ ...c })),
        };
      }
      return next;
    })(),
  };

  engineEvents.push({
    type: "set-card-visuals",
    visuals: computeCardVisuals(projectedState),
  });

  // Update pile properties for complete canastas (7+ cards).
  const pileProperties: Record<
    string,
    {
      layout?: "complete" | "horizontal" | "vertical" | "spread";
      label?: string;
      isHand?: boolean;
    }
  > = {};
  for (const team of ["A", "B"] as const) {
    for (const rank of MELD_RANKS) {
      const pileId = meldPileId(team, rank);
      const cards = pileCards(projectedState.piles[pileId] ?? null);
      if (cards.length >= 7) {
        pileProperties[pileId] = { layout: "complete" };

        // Ensure correct card is on top (Natural: Red, Mixed: Black).
        const isMixed = cards.some(isWild);
        const preferredSuits = isMixed
          ? ["spades", "clubs"]
          : ["hearts", "diamonds"];

        // Find a natural card of the preferred suit to be on top.
        let topCardIdx = cards.findIndex(
          (c) => !isWild(c) && preferredSuits.includes(c.suit)
        );
        // Fallback: any natural card.
        if (topCardIdx === -1) {
          topCardIdx = cards.findIndex((c) => !isWild(c));
        }

        // If a suitable card is found and it's not already at the top, move it.
        if (topCardIdx !== -1 && topCardIdx !== cards.length - 1) {
          engineEvents.push({
            type: "move-cards",
            fromPileId: pileId,
            toPileId: pileId,
            cardIds: [cards[topCardIdx].id],
          });
        }
      } else if (cards.length > 0) {
        // Ensure piles that aren't complete use horizontal layout
        pileProperties[pileId] = { layout: "horizontal" };
      }
    }
  }
  if (Object.keys(pileProperties).length > 0) {
    engineEvents.push({
      type: "set-pile-properties",
      properties: pileProperties,
    });
  }

  engineEvents.push({
    type: "set-rules-state",
    rulesState: { ...rulesState },
  });
}

/** Scores and ends a hand nobody went out of: the match ends at 5000. */
function endHandWithoutGoingOut(
  state: ValidationState,
  handEndState: ValidationState,
  rulesState: CanastaRulesState,
  nextRulesState: CanastaRulesState,
  engineEvents: EngineEvent[],
  result: (handScore: Record<Team, number>) => Text
): ValidationResult {
  const handScore = computeHandScore(handEndState, null, null);
  const updatedGameScore: Record<Team, number> = {
    A: (rulesState.gameScore.A ?? 0) + (handScore.A ?? 0),
    B: (rulesState.gameScore.B ?? 0) + (handScore.B ?? 0),
  };
  const matchEnd = matchEndEvent(updatedGameScore);

  const next: CanastaRulesState = {
    ...nextRulesState,
    phase: matchEnd ? "ended" : "setup",
    hasDealt: false,
    dealerIndex: (rulesState.dealerIndex + 1) % 4,
    gameScore: updatedGameScore,
    lastHandScore: handScore,
    turnPhase: "must-draw",
    tookDiscardThisTurn: false,
    pickedUpFromDiscardCardIds: [],
    cardsPlayedToMeldsThisTurn: [],
    pileTakeMeldCardIds: [],
    result: result(handScore),
  };

  engineEvents.push({ type: "set-current-player", player: null });
  if (matchEnd) engineEvents.push(matchEnd);
  recomputeDerived(state, next, engineEvents);
  return { valid: true, engineEvents };
}

/**
 * Whether the seat going out earns the concealed bonus: it had not melded on
 * an earlier turn, added nothing to its partner's melds, and laid a complete
 * canasta of its own. Only melds made wholly of this turn's cards are its own.
 */
function wentOutConcealed(
  handEndState: ValidationState,
  rulesState: CanastaRulesState,
  playerId: string
): boolean {
  if (rulesState.meldHistory[playerId]?.hasMeldedEver) return false;
  const played = new Set(rulesState.cardsPlayedToMeldsThisTurn);
  let ownCanasta = false;
  for (const id of allMeldPileIdsForTeam(teamFor(playerId))) {
    const cards = pileCards(handEndState.piles[id] ?? null);
    const own = cards.filter((c) => played.has(c.id)).length;
    if (own === 0) continue;
    if (own < cards.length) return false;
    if (cards.length >= 7) ownCanasta = true;
  }
  return ownCanasta;
}

function buildStateFromProjected(
  state: ValidationState,
  projected: ProjectedPiles
): ValidationState {
  return {
    ...state,
    piles: (() => {
      const next: Record<string, ValidationPileSummary> = { ...state.piles };
      for (const [pileId, pile] of Object.entries(projected)) {
        const base = state.piles[pileId] ?? {
          id: pileId,
          ownerId: null,
          size: 0,
        };
        next[pileId] = {
          ...base,
          size: pile.size,
          cards: (pile.cards ?? []).map((c) => ({ ...c })),
        };
      }
      return next;
    })(),
  };
}

/**
 * Generate all viable multi-card meld candidates from a hand.
 * Returns arrays of card IDs that form valid natural or mixed melds.
 *
 * Rules:
 * - Natural meld: 3+ cards of same rank, no wilds
 * - Mixed meld: 2+ naturals + wilds, wilds < naturals
 * - Min total: 3 cards
 */
function generateMeldCandidates(
  hand: SimpleCard[],
  state: ValidationState,
  playerId: string
): number[][] {
  const melds: number[][] = [];
  const myTeam = teamFor(playerId);

  // Group cards by rank (excluding wilds)
  const byRank = new Map<string, number[]>();
  const wilds: number[] = [];

  for (const card of hand) {
    if (isWild(card)) {
      wilds.push(card.id);
    } else if (isNaturalMeldRank(card.rank)) {
      const key = card.rank;
      if (!byRank.has(key)) byRank.set(key, []);
      byRank.get(key)!.push(card.id);
    }
  }

  // Generate natural melds (3+ of same rank, no wilds)
  for (const cardIds of byRank.values()) {
    if (cardIds.length >= 3) {
      melds.push(cardIds.slice(0, 3)); // Only minimal meld of 3 cards
    }
  }

  // Generate mixed melds (natural + wilds, wilds < naturals)
  for (const [rank, naturals] of byRank) {
    if (naturals.length >= 2 && wilds.length > 0) {
      // Check if this rank already has a meld pile started
      const meldPile = pileCards(state.piles[meldPileId(myTeam, rank)] ?? null);
      const existingWilds = meldPile.filter(isWild).length;
      const existingNaturals = meldPile.length - existingWilds;

      // Only try 2 naturals + 1 wild (minimal mixed meld)
      const useNaturals = Math.min(2, naturals.length);
      const useWilds = 1;

      // Constraint: wilds in THIS meld must be < naturals in THIS meld
      if (useWilds >= useNaturals) continue;

      // Constraint: total wilds (pile + hand) must be < total naturals (pile + hand)
      const totalNaturals = useNaturals + existingNaturals;
      const totalWilds = useWilds + existingWilds;
      if (totalWilds >= totalNaturals) continue;

      // Constraint: meld must be at least 3 cards
      const meldSize = useNaturals + useWilds;
      if (meldSize >= 3) {
        melds.push([...naturals.slice(0, useNaturals), wilds[0]]);
      }
    }
  }

  return melds;
}

export const canastaRules: GameRuleModule = {
  evaluateForSeat(state, seat) {
    const { gameScore } = getRulesState(state.rulesState);
    // The match score so far and what the hand would add if it ended now,
    // counted as computeHandScore does, less going out.
    const worth = (team: Team) => {
      let total = gameScore[team] ?? 0;
      let hasMeld = false;
      for (const rank of MELD_RANKS) {
        const cards = cardsOf(state, meldPileId(team, rank));
        if (cards.length > 0) hasMeld = true;
        if (cards.length >= 7) total += cards.some(isWild) ? 300 : 500;
        for (const card of cards) total += cardPointValue(card);
      }
      for (const card of cardsOf(state, `${team}-black3-out`)) {
        total += cardPointValue(card);
      }
      const red3 = cardsOf(state, `${team}-red3`).length;
      total += red3 * (hasMeld ? 100 : -100);
      for (const pid of PLAYERS) {
        if (teamFor(pid) !== team) continue;
        for (const card of cardsOf(state, `${pid}-hand`)) {
          total -= cardPointValue(card);
        }
      }
      return total;
    };
    const mine = teamFor(seat);
    return standingFromLead(worth(mine) - worth(mine === "A" ? "B" : "A"), 400);
  },

  deriveSeatStatusForView(gameState) {
    const { gameScore } = getRulesState(gameState.rulesState);
    return seatNotes(
      gameState.players.map((player) => player.id),
      (seatId) => points(gameScore[teamFor(seatId)] ?? 0)
    );
  },

  listLegalIntentsForPlayer(
    state: ValidationState,
    playerId: string
  ): ClientIntent[] {
    const rulesState = getRulesState(state.rulesState);
    const intents: ClientIntent[] = [];
    const gameId = state.gameId;

    if (state.winner || rulesState.phase === "ended") return intents;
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

    if (state.currentPlayer && state.currentPlayer !== playerId) return intents;

    const candidates: ClientIntent[] = [];
    const myTeam = teamFor(playerId);
    const hand = pileCards(state.piles[`${playerId}-hand`] ?? null);
    const meldPiles = allMeldPileIdsForTeam(myTeam);

    if (rulesState.turnPhase === "must-draw") {
      const deckTop = topCard(state.piles["deck"] ?? null);
      if (deckTop) {
        candidates.push({
          type: "move",
          gameId,
          playerId,
          fromPileId: "deck",
          toPileId: `${playerId}-hand`,
          cardId: deckTop.id,
        });
      }

      const discardTop = topCard(state.piles["discard"] ?? null);
      if (
        discardTop &&
        isNaturalMeldRank(discardTop.rank) &&
        !isWild(discardTop) &&
        !isBlackThree(discardTop)
      ) {
        candidates.push({
          type: "move",
          gameId,
          playerId,
          fromPileId: "discard",
          toPileId: meldPileId(myTeam, discardTop.rank),
          cardId: discardTop.id,
        });
      }

      candidates.push({
        type: "action",
        gameId,
        playerId,
        action: "end-hand-empty-stock",
      });
    } else if (rulesState.turnPhase === "meld-or-discard") {
      candidates.push({ type: "action", gameId, playerId, action: "go-out" });

      // Generate multi-card meld candidates for starting or extending melds
      const meldCandidates = generateMeldCandidates(hand, state, playerId);
      for (const cardIds of meldCandidates) {
        const firstNatural = cardIds
          .map((id) => hand.find((c) => c.id === id))
          .find((c) => c && !isWild(c));

        if (firstNatural && isNaturalMeldRank(firstNatural.rank)) {
          const targetPileId = meldPileId(myTeam, firstNatural.rank);
          candidates.push({
            type: "move",
            gameId,
            playerId,
            fromPileId: `${playerId}-hand`,
            toPileId: targetPileId,
            cardIds,
          });
        }
      }

      // Generate discard candidates
      // Per official Canasta rules, any card in hand can be discarded.
      // Discarding wild cards (2s and Jokers) is legal but strategically poor,
      // and it freezes the discard pile for all players.
      for (const c of hand) {
        candidates.push({
          type: "move",
          gameId,
          playerId,
          fromPileId: `${playerId}-hand`,
          toPileId: "discard",
          cardId: c.id,
        });
        if (isBlackThree(c)) {
          // Allow melding black threes if after melding ALL black threes,
          // at most 1 non-black-three remains (which can be discarded to go out)
          const nonBlackThrees = hand.filter((card) => !isBlackThree(card));
          if (nonBlackThrees.length <= 1 && teamHasCanasta(state, myTeam)) {
            candidates.push({
              type: "move",
              gameId,
              playerId,
              fromPileId: `${playerId}-hand`,
              toPileId: `${myTeam}-black3-out`,
              cardId: c.id,
            });
          }
        }
        // Generate single-card meld candidates
        if (isWild(c)) {
          for (const mid of meldPiles) {
            const existingMeldSize = state.piles[mid]?.size ?? 0;
            if (existingMeldSize < 3) continue;
            if (!canStartOrExtendMeld(state, playerId, mid, c)) {
              candidates.push({
                type: "move",
                gameId,
                playerId,
                fromPileId: `${playerId}-hand`,
                toPileId: mid,
                cardId: c.id,
              });
            }
          }
        } else if (isNaturalMeldRank(c.rank)) {
          const mid = meldPileId(myTeam, c.rank);
          const existingMeldSize = state.piles[mid]?.size ?? 0;
          if (
            existingMeldSize >= 3 &&
            !canStartOrExtendMeld(state, playerId, mid, c)
          ) {
            candidates.push({
              type: "move",
              gameId,
              playerId,
              fromPileId: `${playerId}-hand`,
              toPileId: mid,
              cardId: c.id,
            });
          }
        }
      }

      // Only expose unmeld when the board is currently invalid (e.g., initial meld minimum).
      const commitOutlook = computeCommitOutlook(state, rulesState, playerId);
      const allowUnmeld = commitOutlook.rejectReasons.some((reason) =>
        [
          "INITIAL_MELD_TOO_LOW",
          "MELD_TOO_SMALL",
          "INVALID_BOARD_STATE",
          "HAND_EMPTY_BUT_NO_CANASTA",
        ].includes(reason)
      );
      if (allowUnmeld) {
        const playedThisTurn = Array.from(
          new Set(rulesState.cardsPlayedToMeldsThisTurn ?? [])
        ).filter((id) => !rulesState.pileTakeMeldCardIds.includes(id));
        for (const cardId of playedThisTurn) {
          const sourcePileId = meldPiles.find((mid) =>
            (state.piles[mid]?.cards ?? []).some((c) => c.id === cardId)
          );
          if (!sourcePileId) continue;
          candidates.push({
            type: "move",
            gameId,
            playerId,
            fromPileId: sourcePileId,
            toPileId: `${playerId}-hand`,
            cardId,
          });
        }
      }
    }

    for (const c of candidates) {
      if (this.validate(state, c).valid) {
        intents.push(c);
      }
    }

    return intents;
  },

  /**
   * A person sees every card that may go to a meld, not only those in the
   * bot's minimal melds: each natural on its own (melds are built a card at a
   * time and checked when the turn is committed), and each wild with two
   * naturals. The bot's intents come first, so tapping one of its cards
   * still lays its whole meld.
   */
  listLegalIntentsForView(
    state: ValidationState,
    playerId: string
  ): ClientIntent[] {
    const intents = this.listLegalIntentsForPlayer(state, playerId);
    const rulesState = getRulesState(state.rulesState);
    if (
      rulesState.turnPhase !== "meld-or-discard" ||
      (state.currentPlayer && state.currentPlayer !== playerId)
    ) {
      return intents;
    }
    const myTeam = teamFor(playerId);
    const handPileId = `${playerId}-hand`;
    const hand = pileCards(state.piles[handPileId] ?? null);
    const naturals = (rank: string) =>
      hand.filter((c) => !isWild(c) && c.rank === rank).map((c) => c.id);
    const extra: ClientIntent[] = [];
    for (const c of hand) {
      if (isWild(c)) {
        for (const rank of MELD_RANKS) {
          const toPileId = meldPileId(myTeam, rank);
          extra.push({
            type: "move",
            gameId: state.gameId,
            playerId,
            fromPileId: handPileId,
            toPileId,
            cardId: c.id,
          });
          const pair = naturals(rank).slice(0, 2);
          if (pair.length < 2) continue;
          extra.push({
            type: "move",
            gameId: state.gameId,
            playerId,
            fromPileId: handPileId,
            toPileId,
            cardIds: [...pair, c.id],
          });
        }
      } else if (isNaturalMeldRank(c.rank)) {
        extra.push({
          type: "move",
          gameId: state.gameId,
          playerId,
          fromPileId: handPileId,
          toPileId: meldPileId(myTeam, c.rank),
          cardId: c.id,
        });
      }
    }
    const listed = new Set(intents.map((intent) => JSON.stringify(intent)));
    for (const intent of extra) {
      const key = JSON.stringify(intent);
      if (listed.has(key) || !this.validate(state, intent).valid) continue;
      listed.add(key);
      intents.push(intent);
    }
    return intents;
  },

  deriveDisplay(state: ValidationState) {
    const rulesState = getRulesState(state.rulesState);
    return {
      actions: buildActions(state, rulesState),
      scoreboards: [buildScoreboard(state, rulesState)],
    };
  },

  validate(state: ValidationState, intent: ClientIntent): ValidationResult {
    const rulesState = getRulesState(state.rulesState);
    const engineEvents: EngineEvent[] = [];
    let nextRulesState: CanastaRulesState = { ...rulesState };

    if (!rulesState.hasDealt) {
      if (intent.type !== "action" || intent.action !== "start-game") {
        return {
          valid: false,
          reason: phrase("The game hasn't started yet."),
          engineEvents: [],
        };
      }

      const nextDealNumber = rulesState.dealNumber + 1;

      const shuffledCardIds = shuffleAllCards(state, nextDealNumber, "CANASTA");

      // Gather all cards to the deck before dealing.
      engineEvents.push(
        ...gatherAllCards(state, { previousEvents: engineEvents })
      );

      nextRulesState = {
        ...nextRulesState,
        hasDealt: true,
        phase: "playing",
        dealNumber: nextDealNumber,
        // The first dealer is drawn at random; the deal then passes left.
        dealerIndex:
          rulesState.dealNumber === 0
            ? stringToSeed(state.seed || "CANASTA") % 4
            : rulesState.dealerIndex,
        turnPhase: "must-draw",
        turnStartTeamHadMeld: { A: false, B: false },
        tookDiscardThisTurn: false,
        pickedUpFromDiscardCardIds: [],
        cardsPlayedToMeldsThisTurn: [],
        pileTakeMeldCardIds: [],
        meldHistory: {},
      };

      // Deal 11 cards each, clockwise from left of dealer
      const dealer = PLAYERS[nextRulesState.dealerIndex % 4];
      const first = nextPlayerClockwise(dealer);
      const order = [
        first,
        nextPlayerClockwise(first),
        nextPlayerClockwise(nextPlayerClockwise(first)),
        dealer,
      ];

      nextRulesState = {
        ...nextRulesState,
      };

      const { events: dealEvents, nextIndex: afterDealIdx } =
        distributeRoundRobin(
          shuffledCardIds,
          order.map((p) => `${p}-hand`),
          11
        );
      engineEvents.push(...dealEvents);

      // Start discard pile
      engineEvents.push({
        type: "move-cards",
        fromPileId: "deck",
        toPileId: "discard",
        cardIds: [shuffledCardIds[afterDealIdx]],
      });

      ensureInitialDiscardTopIsLegal(state, engineEvents);

      // Auto-lay red threes + replacements for all players.
      for (const pid of PLAYERS) {
        moveRedThreesOut(state, pid, engineEvents);
      }

      const afterDealProjected = projectPilesAfterEvents(state, engineEvents);
      const afterDealState = buildStateFromProjected(state, afterDealProjected);

      // Add hand start message to recap
      const handStartMessage = phrase("Hand {n} started (dealer {dealer}).", {
        n: nextDealNumber,
        dealer,
      });
      nextRulesState = {
        ...nextRulesState,
        turnStartTeamHadMeld: {
          A: teamHasAnyMeld(afterDealState, "A"),
          B: teamHasAnyMeld(afterDealState, "B"),
        },
        recap: [...nextRulesState.recap, handStartMessage],
      };
      engineEvents.push({ type: "set-current-player", player: first });
      recomputeDerived(state, nextRulesState, engineEvents);
      return { valid: true, engineEvents };
    }

    if (rulesState.phase !== "playing") {
      return {
        valid: false,
        reason: phrase("The game is over."),
        engineEvents: [],
      };
    }

    const current = state.currentPlayer;
    if (!current) {
      return {
        valid: false,
        reason: "No current player is set.",
        engineEvents: [],
      };
    }
    if (intent.playerId !== current) {
      return {
        valid: false,
        reason: phrase("It's not your turn yet."),
        engineEvents: [],
      };
    }

    // Actions
    if (intent.type === "action") {
      if (intent.action === "go-out") {
        if (rulesState.turnPhase !== "meld-or-discard") {
          return {
            valid: false,
            reason: phrase("Draw first: you can go out after drawing."),
            engineEvents: [],
          };
        }
        const hand = pileCards(state.piles[`${current}-hand`] ?? null);
        if (hand.length !== 0) {
          return {
            valid: false,
            reason: phrase(
              "You can go out without a discard only when your hand is empty."
            ),
            engineEvents: [],
          };
        }
        const team = teamFor(current);
        if (!teamHasCanasta(state, team)) {
          return {
            valid: false,
            reason: phrase("Your team needs a canasta before you can go out."),
            engineEvents: [],
          };
        }
        // Going out ends the turn as a discard does, with the same checks.
        const boardError = checkBoardValidity(state, team, rulesState, current);
        if (boardError) {
          return { valid: false, reason: boardError, engineEvents: [] };
        }

        // Score and end the hand.
        const projected = projectPilesAfterEvents(state, engineEvents);
        const handEndState = buildStateFromProjected(state, projected);

        const concealed = wentOutConcealed(handEndState, rulesState, current);
        const handScore = computeHandScore(
          handEndState,
          team,
          concealed ? team : null
        );
        const updatedGameScore: Record<Team, number> = {
          A: (rulesState.gameScore.A ?? 0) + (handScore.A ?? 0),
          B: (rulesState.gameScore.B ?? 0) + (handScore.B ?? 0),
        };

        const matchEnd = matchEndEvent(updatedGameScore);

        nextRulesState = {
          ...nextRulesState,
          phase: matchEnd ? "ended" : "setup",
          hasDealt: false,
          dealerIndex: (rulesState.dealerIndex + 1) % 4,
          gameScore: updatedGameScore,
          lastHandScore: handScore,
          turnPhase: "must-draw",
          tookDiscardThisTurn: false,
          pickedUpFromDiscardCardIds: [],
          cardsPlayedToMeldsThisTurn: [],
          pileTakeMeldCardIds: [],
          result: phrase(
            "Hand {n}: {player} went out. Team A: {a}, Team B: {b}.",
            {
              n: rulesState.dealNumber,
              player: current,
              a: handScore.A,
              b: handScore.B,
            }
          ),
        };

        engineEvents.push({ type: "set-current-player", player: null });
        if (matchEnd) engineEvents.push(matchEnd);
        recomputeDerived(state, nextRulesState, engineEvents);
        return { valid: true, engineEvents };
      }

      if (intent.action === "end-hand-empty-stock") {
        if (rulesState.turnPhase !== "must-draw") {
          return {
            valid: false,
            reason: phrase(
              "The hand can end only at the start of a turn, when the stock is empty."
            ),
            engineEvents: [],
          };
        }
        if ((state.piles["deck"]?.size ?? 0) !== 0) {
          return {
            valid: false,
            reason: phrase("The stock isn't empty yet: draw a card."),
            engineEvents: [],
          };
        }

        // The take is forced only onto an unfrozen pile whose top card
        // matches a meld the side already has. Asks the take's own
        // validation too: a seat refused both could not move.
        const discardTop = topCard(state.piles["discard"] ?? null);
        const mustTake =
          discardTop !== null &&
          !isDiscardFrozen(state) &&
          isNaturalMeldRank(discardTop.rank) &&
          (state.piles[meldPileId(teamFor(current), discardTop.rank)]?.size ??
            0) > 0 &&
          this.validate(state, {
            type: "move",
            gameId: intent.gameId,
            playerId: current,
            fromPileId: "discard",
            toPileId: meldPileId(teamFor(current), discardTop.rank),
            cardId: discardTop.id,
          }).valid;

        if (mustTake) {
          return {
            valid: false,
            reason: phrase(
              "The stock is empty, so you must take the discard pile ({card} on top).",
              { card: formatCard(discardTop!.rank, discardTop!.suit) }
            ),
            engineEvents: [],
          };
        }

        return endHandWithoutGoingOut(
          state,
          state,
          rulesState,
          nextRulesState,
          engineEvents,
          (handScore) =>
            phrase("Hand {n}: the stock ran out. Team A: {a}, Team B: {b}.", {
              n: rulesState.dealNumber,
              a: handScore.A,
              b: handScore.B,
            })
        );
      }

      return {
        valid: false,
        reason: phrase("That isn't possible right now."),
        engineEvents: [],
      };
    }

    // Moves
    if (intent.type === "move") {
      const from = intent.fromPileId;
      const to = intent.toPileId;

      // Extract cardId for single-card moves
      // Multi-card melds are handled separately in the meld section below

      // Drawing from stock: drag the top stock card to your hand.
      if (
        rulesState.turnPhase === "must-draw" &&
        from === "deck" &&
        to === `${current}-hand`
      ) {
        if (intent.cardId! === undefined) {
          return {
            valid: false,
            reason: "Drawing from deck requires single cardId.",
            engineEvents: [],
          };
        }
        const deck = pileCards(state.piles["deck"]);
        if (deck.length === 0) {
          return {
            valid: false,
            reason: phrase("The stock is empty."),
            engineEvents: [],
          };
        }
        const top = deck[deck.length - 1];
        if (intent.cardId! !== top.id) {
          return {
            valid: false,
            reason: phrase("Take the top card of the stock."),
            engineEvents: [],
          };
        }

        engineEvents.push({
          type: "move-cards",
          fromPileId: "deck",
          toPileId: `${current}-hand`,
          cardIds: [top.id],
        });

        // A red three that was the last card ends play: no meld, no discard.
        if (moveRedThreesOut(state, current, engineEvents)) {
          return endHandWithoutGoingOut(
            state,
            buildStateFromProjected(
              state,
              projectPilesAfterEvents(state, engineEvents)
            ),
            rulesState,
            nextRulesState,
            engineEvents,
            (handScore) =>
              phrase(
                "Hand {n}: {player} drew a red three as the last card of the stock. Team A: {a}, Team B: {b}.",
                {
                  n: rulesState.dealNumber,
                  player: current,
                  a: handScore.A,
                  b: handScore.B,
                }
              )
          );
        }

        nextRulesState = {
          ...nextRulesState,
          turnPhase: "meld-or-discard",
          tookDiscardThisTurn: false,
          pickedUpFromDiscardCardIds: [],
          cardsPlayedToMeldsThisTurn: [],
          pileTakeMeldCardIds: [],
        };

        recomputeDerived(state, nextRulesState, engineEvents);
        return { valid: true, engineEvents };
      }

      // Taking the discard pile: drag top discard to your team's meld pile.
      if (rulesState.turnPhase === "must-draw" && from === "discard") {
        if (intent.cardId! === undefined) {
          return {
            valid: false,
            reason: "Taking discard requires single cardId.",
            engineEvents: [],
          };
        }
        const discard = pileCards(state.piles["discard"]);
        if (discard.length === 0) {
          return {
            valid: false,
            reason: phrase("The discard pile is empty."),
            engineEvents: [],
          };
        }
        const top = discard[discard.length - 1];
        if (intent.cardId! !== top.id) {
          return {
            valid: false,
            reason: phrase("Take the top card of the discard pile."),
            engineEvents: [],
          };
        }
        if (isWild(top) || isBlackThree(top)) {
          return {
            valid: false,
            reason: phrase(
              "You can't take the discard pile when a wild card or black three is on top."
            ),
            engineEvents: [],
          };
        }
        if (!isNaturalMeldRank(top.rank)) {
          return {
            valid: false,
            reason: phrase("The top card of the discard pile can't be melded."),
            engineEvents: [],
          };
        }

        const myTeam = teamFor(current);
        const expectedMeldPile = meldPileId(myTeam, top.rank);
        if (to !== expectedMeldPile) {
          return {
            valid: false,
            reason: phrase(
              "To take the discard pile, drag {card} onto your team's meld of {rank}s.",
              { card: formatCard(top.rank, top.suit), rank: top.rank }
            ),
            engineEvents: [],
          };
        }

        const frozenAgainstMe =
          isDiscardFrozen(state) || !teamHasAnyMeld(state, myTeam);
        const myHand = pileCards(state.piles[`${current}-hand`]);
        const naturals = myHand.filter(
          (c) => !isWild(c) && c.rank === top.rank
        );
        const wilds = myHand.filter(isWild);

        const meldPileBefore = pileCards(state.piles[expectedMeldPile]);
        const hasExistingMeld = meldPileBefore.length > 0;

        let neededFromHand: SimpleCard[] = [];
        if (frozenAgainstMe) {
          if (naturals.length < 2) {
            return {
              valid: false,
              reason: phrase(
                "The discard pile is frozen: you need two natural {rank}s in your hand to take it.",
                { rank: top.rank }
              ),
              engineEvents: [],
            };
          }
          neededFromHand = naturals.slice(0, 2);
        } else if (hasExistingMeld) {
          neededFromHand = [];
        } else {
          // Not frozen and starting a meld: need two cards from hand that, with top discard,
          // yield a meld with at least 2 naturals.
          if (naturals.length >= 2) {
            neededFromHand = naturals.slice(0, 2);
          } else if (naturals.length >= 1 && wilds.length >= 1) {
            neededFromHand = [naturals[0], wilds[0]];
          } else {
            return {
              valid: false,
              reason: phrase(
                "To take the pile, you need two {rank}s, or one {rank} and a wild card, to meld with the top card.",
                { rank: top.rank }
              ),
              engineEvents: [],
            };
          }
        }

        if (!canMeetInitialMeldMinimum(state, rulesState, current, top, true)) {
          return {
            valid: false,
            reason: initialMeldShort(rulesState, current),
            engineEvents: [],
          };
        }

        // As with a meld: without a canasta, a take must leave two cards in
        // hand, or the last one could be neither melded nor discarded.
        const rest = discard.slice(0, discard.length - 1);
        const handAfter =
          myHand.length -
          neededFromHand.length +
          rest.filter((c) => !isRedThree(c)).length;
        const makesCanasta =
          meldPileBefore.length + neededFromHand.length + 1 >= 7;
        if (handAfter < 2 && !makesCanasta && !teamHasCanasta(state, myTeam)) {
          return {
            valid: false,
            reason: phrase(
              "Keep two cards in hand until your team has a canasta: you can't go out yet."
            ),
            engineEvents: [],
          };
        }

        // Move required hand cards first, then the top discard, then pick up the rest into hand.
        for (const c of neededFromHand) {
          engineEvents.push({
            type: "move-cards",
            fromPileId: `${current}-hand`,
            toPileId: expectedMeldPile,
            cardIds: [c.id],
          });
        }

        engineEvents.push({
          type: "move-cards",
          fromPileId: "discard",
          toPileId: expectedMeldPile,
          cardIds: [top.id],
        });

        if (rest.length > 0) {
          engineEvents.push({
            type: "move-cards",
            fromPileId: "discard",
            toPileId: `${current}-hand`,
            cardIds: rest.map((c) => c.id) as [number, ...number[]],
          });
        }

        // If a red three was buried in the discard pile (only possible from initial flip),
        // it is laid out but does not draw a replacement.
        const red3sFromDiscard = rest.filter(isRedThree);
        for (const c of red3sFromDiscard) {
          engineEvents.push({
            type: "move-cards",
            fromPileId: `${current}-hand`,
            toPileId: `${myTeam}-red3`,
            cardIds: [c.id],
          });
        }

        nextRulesState = {
          ...nextRulesState,
          turnPhase: "meld-or-discard",
          tookDiscardThisTurn: true,
          pickedUpFromDiscardCardIds: rest.map((c) => c.id),
          cardsPlayedToMeldsThisTurn: [
            ...nextRulesState.cardsPlayedToMeldsThisTurn,
            top.id,
            ...neededFromHand.map((c) => c.id),
          ],
          pileTakeMeldCardIds: [top.id, ...neededFromHand.map((c) => c.id)],
        };
        recomputeDerived(state, nextRulesState, engineEvents);
        return { valid: true, engineEvents };
      }

      // Taking back cards from meld (Unmeld)
      const myTeam = teamFor(current);
      if (
        rulesState.turnPhase === "meld-or-discard" &&
        from.startsWith(`${myTeam}-meld-`) &&
        to === `${current}-hand`
      ) {
        if (intent.cardId! === undefined) {
          return {
            valid: false,
            reason: "Unmeld requires single cardId.",
            engineEvents: [],
          };
        }
        // The top discard must stay melded, with the cards that took it.
        if (rulesState.pileTakeMeldCardIds.includes(intent.cardId!)) {
          return {
            valid: false,
            reason: phrase(
              "The cards that took the discard pile stay in their meld."
            ),
            engineEvents: [],
          };
        }
        // Engine guarantees card exists in source pile
        if (!rulesState.cardsPlayedToMeldsThisTurn.includes(intent.cardId!)) {
          return {
            valid: false,
            reason: phrase(
              "You can only take back cards you melded this turn."
            ),
            engineEvents: [],
          };
        }

        // Apply the move
        engineEvents.push({
          type: "move-cards",
          fromPileId: from,
          toPileId: to,
          cardIds: [intent.cardId!],
        });

        // Remove from tracking list
        nextRulesState = {
          ...nextRulesState,
          cardsPlayedToMeldsThisTurn:
            nextRulesState.cardsPlayedToMeldsThisTurn.filter(
              (id) => id !== intent.cardId!
            ),
        };

        recomputeDerived(state, nextRulesState, engineEvents);
        return { valid: true, engineEvents };
      }

      // Melding from hand to team meld piles
      if (
        rulesState.turnPhase === "meld-or-discard" &&
        from === `${current}-hand`
      ) {
        // Black threes out meld pile (only legal on the final going-out turn; enforced at end of turn).
        if (to === `${teamFor(current)}-black3-out`) {
          if (intent.cardId! === undefined) {
            return {
              valid: false,
              reason: "Black three out requires single cardId.",
              engineEvents: [],
            };
          }
          const hand = pileCards(state.piles[`${current}-hand`]);
          // Engine guarantees card exists in source pile
          const moving = hand.find((c) => c.id === intent.cardId!)!;
          if (!isBlackThree(moving)) {
            return {
              valid: false,
              reason: phrase("Only black threes can be melded here."),
              engineEvents: [],
            };
          }
          // Allow melding black threes if at most 1 non-black-three remains
          // (which can be discarded to go out)
          const nonBlackThrees = hand.filter((c) => !isBlackThree(c));
          if (nonBlackThrees.length > 1) {
            return {
              valid: false,
              reason: phrase(
                "Black threes can only be melded when going out (at most one other card to discard)."
              ),
              engineEvents: [],
            };
          }
          if (!teamHasCanasta(state, teamFor(current))) {
            return {
              valid: false,
              reason: phrase(
                "Your team needs a canasta before you can go out."
              ),
              engineEvents: [],
            };
          }
          // The meld counts only with three or four black threes; one that
          // can never reach three would leave the seat unable to go out.
          const blackThreesAvailable =
            pileCards(state.piles[to] ?? null).length +
            hand.filter(isBlackThree).length;
          if (blackThreesAvailable < 3) {
            return {
              valid: false,
              reason: phrase(
                "Black threes are melded three or four together, and only when going out."
              ),
              engineEvents: [],
            };
          }
          engineEvents.push({
            type: "move-cards",
            fromPileId: `${current}-hand`,
            toPileId: to,
            cardIds: [intent.cardId!],
          });
          recomputeDerived(state, nextRulesState, engineEvents);
          return { valid: true, engineEvents };
        }

        // Discard to end turn
        if (to === "discard") {
          if (intent.cardId! === undefined) {
            return {
              valid: false,
              reason: "Discard requires single cardId.",
              engineEvents: [],
            };
          }
          const hand = pileCards(state.piles[`${current}-hand`] ?? null);
          // Engine guarantees card exists in source pile
          const moving = hand.find((c) => c.id === intent.cardId!)!;

          // If your team does not yet have a canasta, you are not allowed to go out by discarding your last card.
          const myTeam = teamFor(current);
          if (hand.length === 1 && !teamHasCanasta(state, myTeam)) {
            return {
              valid: false,
              reason: phrase(
                "Your team needs a canasta before you can go out."
              ),
              engineEvents: [],
            };
          }

          engineEvents.push({
            type: "move-cards",
            fromPileId: `${current}-hand`,
            toPileId: "discard",
            cardIds: [intent.cardId!],
          });

          // Validate meld pile invariants at end of turn.
          const projected = projectPilesAfterEvents(state, engineEvents);
          const afterDiscardState = buildStateFromProjected(state, projected);
          const boardError = checkBoardValidity(
            afterDiscardState,
            myTeam,
            rulesState,
            current
          );

          if (boardError) {
            return {
              valid: false,
              reason: boardError,
              engineEvents: [],
            };
          }

          const afterHand = projected[`${current}-hand`];
          const wentOut = (afterHand?.size ?? 0) === 0;
          const turnDigest = formatTurnDigest(current, nextRulesState, moving);
          nextRulesState.recap = [...nextRulesState.recap, turnDigest];
          // Black threes meld is only legal as part of going out.
          if (!wentOut) {
            const black3Out = projected[`${myTeam}-black3-out`]?.cardIds ?? [];
            if (black3Out.length > 0) {
              return {
                valid: false,
                reason: phrase(
                  "Black threes can only be melded when going out."
                ),
                engineEvents: [],
              };
            }
          }
          if (wentOut) {
            if (!teamHasCanasta(state, myTeam)) {
              // Note: completing the canasta and going out on same turn is allowed; check after projected.
              const handEndStateAfterDiscardCheck = buildStateFromProjected(
                state,
                projected
              );
              if (!teamHasCanasta(handEndStateAfterDiscardCheck, myTeam)) {
                return {
                  valid: false,
                  reason: phrase(
                    "Your team needs a canasta before you can go out."
                  ),
                  engineEvents: [],
                };
              }
            }

            const handEndState = buildStateFromProjected(state, projected);

            const concealed = wentOutConcealed(
              handEndState,
              rulesState,
              current
            );
            const handScore = computeHandScore(
              handEndState,
              myTeam,
              concealed ? myTeam : null
            );
            const updatedGameScore: Record<Team, number> = {
              A: (rulesState.gameScore.A ?? 0) + (handScore.A ?? 0),
              B: (rulesState.gameScore.B ?? 0) + (handScore.B ?? 0),
            };

            const matchEnd = matchEndEvent(updatedGameScore);

            // Collapse recap to hand summary
            const handSummary = phrase(
              "Hand {n}: {player} went out. Hand: A {a}, B {b}. Total: A {totalA}, B {totalB}.",
              {
                n: rulesState.dealNumber,
                player: current,
                a: handScore.A,
                b: handScore.B,
                totalA: updatedGameScore.A,
                totalB: updatedGameScore.B,
              }
            );

            nextRulesState = {
              ...nextRulesState,
              phase: matchEnd ? "ended" : "setup",
              hasDealt: false,
              dealerIndex: (rulesState.dealerIndex + 1) % 4,
              gameScore: updatedGameScore,
              lastHandScore: handScore,
              turnPhase: "must-draw",
              tookDiscardThisTurn: false,
              pickedUpFromDiscardCardIds: [],
              result: phrase(
                "Hand {n}: {player} went out. Team A: {a}, Team B: {b}.",
                {
                  n: rulesState.dealNumber,
                  player: current,
                  a: handScore.A,
                  b: handScore.B,
                }
              ),
              recap: [handSummary], // Collapse to hand summary for new hand
            };

            engineEvents.push({ type: "set-current-player", player: null });
            if (matchEnd) engineEvents.push(matchEnd);
            recomputeDerived(state, nextRulesState, engineEvents);
            return { valid: true, engineEvents };
          }

          // Normal turn end: advance player, reset per-turn flags.
          const finalHandStateAfterDiscard = buildStateFromProjected(
            state,
            projected
          );
          nextRulesState = {
            ...nextRulesState,
            turnPhase: "must-draw",
            tookDiscardThisTurn: false,
            pickedUpFromDiscardCardIds: [],
            cardsPlayedToMeldsThisTurn: [],
            pileTakeMeldCardIds: [],
            turnStartTeamHadMeld: {
              A: teamHasAnyMeld(finalHandStateAfterDiscard, "A"),
              B: teamHasAnyMeld(finalHandStateAfterDiscard, "B"),
            },
            meldHistory:
              rulesState.cardsPlayedToMeldsThisTurn.length > 0
                ? {
                    ...rulesState.meldHistory,
                    [current]: { hasMeldedEver: true },
                  }
                : rulesState.meldHistory,
          };
          engineEvents.push({
            type: "set-current-player",
            player: nextPlayerClockwise(current),
          });
          recomputeDerived(state, nextRulesState, engineEvents);
          return { valid: true, engineEvents };
        }

        // Move to meld piles (team piles only)
        const myTeam = teamFor(current);
        const allowedPrefix = `${myTeam}-meld-`;
        if (!to.startsWith(allowedPrefix)) {
          return {
            valid: false,
            reason: phrase("Meld only onto your own team's melds."),
            engineEvents: [],
          };
        }

        const targetRank = to.replace(allowedPrefix, "");
        if (!isNaturalMeldRank(targetRank)) {
          return {
            valid: false,
            reason: phrase("Melds are made of 4s up to aces."),
            engineEvents: [],
          };
        }

        const hand = pileCards(state.piles[`${current}-hand`] ?? null);

        // Support both single-card and multi-card melds
        const currentCardIds =
          intent.cardId! !== undefined
            ? [intent.cardId!]
            : [...intent.cardIds!];
        const movingCards = currentCardIds
          .map((id) => hand.find((c) => c.id === id))
          .filter((c): c is SimpleCard => !!c);

        if (movingCards.length !== currentCardIds.length) {
          return {
            valid: false,
            reason: phrase("Those cards aren't all in your hand."),
            engineEvents: [],
          };
        }

        // Validate all cards in the meld
        for (const moving of movingCards) {
          if (isRedThree(moving)) {
            return {
              valid: false,
              reason: phrase(
                "Red threes ({card}) are laid out for you automatically.",
                { card: formatCard(moving.rank, moving.suit) }
              ),
              engineEvents: [],
            };
          }
          if (isBlackThree(moving)) {
            return {
              valid: false,
              reason: phrase(
                "Black threes ({card}) can be melded, three or four together, only when you go out.",
                { card: formatCard(moving.rank, moving.suit) }
              ),
              engineEvents: [],
            };
          }
        }

        // For multi-card melds, validate the group as a whole
        if (movingCards.length >= 3) {
          const naturals = movingCards.filter((c) => !isWild(c));
          const wilds = movingCards.filter(isWild);

          // All naturals must match the target rank
          for (const natural of naturals) {
            if (natural.rank !== targetRank) {
              return {
                valid: false,
                reason: phrase("Only {rank}s and wild cards go in this meld.", {
                  rank: targetRank,
                }),
                engineEvents: [],
              };
            }
          }

          // Check if starting a new meld: need at least 2 naturals
          const existingPile = pileCards(state.piles[to] ?? null);
          const existingNaturals = existingPile.filter(
            (c) => !isWild(c) && c.rank === targetRank
          ).length;
          if (existingPile.length === 0 && naturals.length < 2) {
            return {
              valid: false,
              reason: phrase("You need two natural {rank}s to start a meld.", {
                rank: targetRank,
              }),
              engineEvents: [],
            };
          }

          // If adding wilds to existing pile, check pile has at least 2 naturals
          if (wilds.length > 0 && existingNaturals + naturals.length < 2) {
            return {
              valid: false,
              reason: phrase(
                "Wild cards can only be added after at least two natural cards are in the meld."
              ),
              engineEvents: [],
            };
          }

          // Check initial meld minimum for the first natural card
          if (
            naturals.length > 0 &&
            !canMeetInitialMeldMinimum(state, rulesState, current, naturals[0])
          ) {
            return {
              valid: false,
              reason: initialMeldShort(rulesState, current),
              engineEvents: [],
            };
          }
        } else {
          // Single or dual-card meld - use existing validation
          const moving = movingCards[0];
          if (!canMeetInitialMeldMinimum(state, rulesState, current, moving)) {
            return {
              valid: false,
              reason: initialMeldShort(rulesState, current),
              engineEvents: [],
            };
          }
          const meldGuardrailError = canStartOrExtendMeld(
            state,
            current,
            to,
            moving
          );
          if (meldGuardrailError) {
            return {
              valid: false,
              reason: meldGuardrailError,
              engineEvents: [],
            };
          }
        }

        // Apply the move
        engineEvents.push({
          type: "move-cards",
          fromPileId: `${current}-hand`,
          toPileId: to,
          cardIds: currentCardIds as [number, ...number[]],
        });

        // Track that we played these cards this turn
        nextRulesState = {
          ...nextRulesState,
          cardsPlayedToMeldsThisTurn: [
            ...nextRulesState.cardsPlayedToMeldsThisTurn,
            ...currentCardIds,
          ],
        };

        // Validate target pile constraints immediately (no wrong ranks, max wilds, min naturals if non-empty).
        const projected = projectPilesAfterEvents(state, engineEvents);
        const targetPileCards = projected[to]?.cards ?? [];
        const err = validateMeldPileContents(
          targetPileCards,
          targetRank,
          false
        );
        if (err) {
          return { valid: false, reason: err, engineEvents: [] };
        }
        const projectedState = buildStateFromProjected(state, projected);
        const remainingHandSize =
          projectedState.piles[`${current}-hand`]?.size ?? 0;
        // Without a canasta the last card can be neither melded nor discarded
        // (either would go out), so a meld must leave two cards in hand.
        if (remainingHandSize < 2 && !teamHasCanasta(projectedState, myTeam)) {
          return {
            valid: false,
            reason: phrase(
              "Keep two cards in hand until your team has a canasta: you can't go out yet."
            ),
            engineEvents: [],
          };
        }

        const before = pileCards(state.piles[to] ?? null);

        if (before.length < 7 && targetPileCards.length >= 7) {
          const wildCount = targetPileCards.filter(isWild).length;
          const params = { team: myTeam, rank: targetRank };
          engineEvents.push({
            type: "announce",
            text:
              wildCount === 0
                ? phrase(
                    "Team {team} made a natural canasta of {rank}s!",
                    params
                  )
                : phrase(
                    "Team {team} made a mixed canasta of {rank}s!",
                    params
                  ),
            anchor: { type: "pile", pileId: to },
          });
        }

        recomputeDerived(state, nextRulesState, engineEvents);
        return { valid: true, engineEvents };
      }

      return {
        valid: false,
        reason: getTurnPhaseGuidance(rulesState.turnPhase),
        engineEvents: [],
      };
    }

    return {
      valid: false,
      reason: phrase("That isn't possible right now. {hint}", {
        hint: getTurnPhaseGuidance(rulesState.turnPhase),
      }),
      engineEvents: [],
    };
  },
};

const canastaAiSupport: AiSupport = {
  /** Announces a hand-to-meld move the AI is left to make after melding. */
  announceOnlyMove(viewRulesState, intent) {
    const rulesState = getRulesState(viewRulesState);
    const isFollowUpMove =
      rulesState.cardsPlayedToMeldsThisTurn.length > 0 &&
      intent.type === "move" &&
      intent.fromPileId.endsWith("-hand") &&
      intent.toPileId !== "discard";
    return isFollowUpMove ? "Auto-applied follow-up move." : null;
  },
};

export const canastaPlugin: GamePlugin = {
  id: "canasta",
  ruleModule: canastaRules,
  validationHints: (() => {
    const hints: ValidationHints = {
      // Rules need to enumerate the deck for dealing/drawing and the public discard/meld piles.
      sharedPileIds: [
        "deck",
        "discard",
        "A-red3",
        "B-red3",
        "A-black3-out",
        "B-black3-out",
        ...allMeldPileIdsForTeam("A"),
        ...allMeldPileIdsForTeam("B"),
      ],
      // Hand visibility: Rules can see all hands.
      isPileAlwaysVisibleToRules: (pid) => pid.endsWith("-hand"),
    };
    return hints;
  })(),
  aiSupport: canastaAiSupport,
};

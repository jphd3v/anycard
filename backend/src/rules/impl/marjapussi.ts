/**
 * Marjapussi (original card values, 4-player partnerships).
 *
 * The winner of a trick may make one attempt to declare a marriage before
 * leading: its own, partner's (partner names the suit), or the other half
 * of a lone King or Queen. The first marriage sets trumps. Hands score game
 * points, and a side wins on exactly 10.
 */
import type {
  GameRuleModule,
  GamePlugin,
  ValidationHints,
} from "../interface.js";
import type {
  ValidationState,
  ValidationPileSummary,
} from "../../validation-state.js";
import type {
  ActionCell,
  ActionGrid,
  ClientIntent,
  Scoreboard,
} from "../../../../shared/schemas.js";
import {
  EngineEvent,
  ValidationResult,
} from "../../../../shared/validation.js";
import { getSuitSymbol } from "../../util/card-notation.js";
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
  phrase,
  seatRef,
  type Text,
} from "../../../../shared/phrase.js";
import { trickCaption } from "../util/tricks.js";
import { collectTrick, plainTrickWinner } from "../util/tricks.js";

const PLAYERS = ["N", "E", "S", "W"] as const;
/** Each seat keeps the tricks it wins; a side's are both its seats'. */
const SIDE_SEATS: Record<Partnership, string[]> = {
  NS: ["N", "S"],
  EW: ["E", "W"],
};
const wonPileOf = (seat: string) => `${seat}-won`;
const SUITS = ["clubs", "diamonds", "hearts", "spades"] as const;
const TARGET = 10;
const OVER_TARGET_SCORE = 7;

const DECLARE_SELF = "declare-marriage-self-";
const ASK_MARRIAGE = "ask-partner-marriage";
const ASK_HALF = "ask-half-";
const ANSWER_MARRIAGE = "answer-marriage-";

type Suit = (typeof SUITS)[number];
type Partnership = "NS" | "EW";
type Phase = "setup" | "play" | "game-over";
type Rank = "6" | "7" | "8" | "9" | "J" | "Q" | "K" | "10" | "A";

interface PlayedCard {
  cardId: number;
  player: string;
  suit: Suit;
  rank: Rank;
}

interface MarriageEntry {
  suit: Suit;
  team: Partnership;
  /** Game points: 2 for the marriage that set trumps, 1 for a later one. */
  points: number;
}

interface MarjapussiRulesState {
  hasDealt: boolean;
  phase: Phase;
  dealNumber: number;
  /** Null until the first deal, which draws the dealer from the seed. */
  dealerIndex: number | null;
  trickNumber: number;
  trickLeader: string | null;
  currentTrick: { cards: PlayedCard[]; leadSuit: Suit | null };
  trumpSuit: Suit | null;
  marriages: MarriageEntry[];
  gamePoints: Record<Partnership, number>;
  /** A seat whose marriages are broken can't declare them or be asked for one. */
  broken: Record<string, boolean>;
  /** Partner holds more than one marriage and must name the suit. */
  pendingAsk: { asker: string } | null;
  lastTrickWinner: string | null;
  /** The leader has just won a trick and has not yet tried to declare. */
  canDeclare: boolean;
  result: Text | null;
}

const TRICK_RANK_VALUE: Record<string, number> = {
  "6": 1,
  "7": 2,
  "8": 3,
  "9": 4,
  J: 5,
  Q: 6,
  K: 7,
  "10": 8,
  A: 9,
};

const CARD_POINT_VALUE: Record<string, number> = {
  A: 11,
  "10": 10,
  K: 4,
  Q: 3,
  J: 2,
  "9": 0,
  "8": 0,
  "7": 0,
  "6": 0,
};

const NO_BROKEN: Record<string, boolean> = {
  N: false,
  E: false,
  S: false,
  W: false,
};

function partnershipFor(playerId: string | null): Partnership {
  if (playerId === "N" || playerId === "S") return "NS";
  return "EW";
}

function partnerOf(playerId: string): string {
  switch (playerId) {
    case "N":
      return "S";
    case "S":
      return "N";
    case "E":
      return "W";
    case "W":
    default:
      return "E";
  }
}

function nextPlayerId(playerId: string): string {
  const idx = PLAYERS.indexOf(playerId as (typeof PLAYERS)[number]);
  if (idx === -1) return PLAYERS[0];
  return PLAYERS[(idx + 1) % PLAYERS.length];
}

function rankValueForTrick(rank: string): number {
  return TRICK_RANK_VALUE[rank] ?? 0;
}

function cardPointValue(rank: string): number {
  return CARD_POINT_VALUE[rank] ?? 0;
}

function teamName(team: Partnership): Text {
  return team === "NS"
    ? phrase("Team NS (North & South)")
    : phrase("Team EW (East & West)");
}

function getRulesState(raw: unknown): MarjapussiRulesState {
  const base: MarjapussiRulesState = {
    hasDealt: false,
    phase: "setup",
    dealNumber: 0,
    dealerIndex: null,
    trickNumber: 1,
    trickLeader: null,
    currentTrick: { cards: [], leadSuit: null },
    trumpSuit: null,
    marriages: [],
    gamePoints: { NS: 0, EW: 0 },
    broken: NO_BROKEN,
    pendingAsk: null,
    lastTrickWinner: null,
    canDeclare: false,
    result: null,
  };

  if (!raw || typeof raw !== "object") {
    return base;
  }

  const obj = raw as Partial<MarjapussiRulesState>;
  const currentTrick =
    obj.currentTrick && typeof obj.currentTrick === "object"
      ? {
          cards: Array.isArray(obj.currentTrick.cards)
            ? obj.currentTrick.cards
            : [],
          leadSuit: obj.currentTrick.leadSuit ?? null,
        }
      : base.currentTrick;

  return {
    ...base,
    ...obj,
    currentTrick,
    dealerIndex: obj.dealerIndex ?? null,
    marriages: Array.isArray(obj.marriages) ? obj.marriages : base.marriages,
    gamePoints: obj.gamePoints ?? base.gamePoints,
    broken: obj.broken ?? base.broken,
    pendingAsk: obj.pendingAsk ?? null,
    phase: (obj.phase as Phase) ?? base.phase,
    result: obj.result ?? base.result,
  };
}

function buildRankLookup(
  state: ValidationState
): Record<number, { rank: string; suit: string }> {
  const lookup: Record<number, { rank: string; suit: string }> = {};
  for (const pile of Object.values(state.piles)) {
    if (!pile.cards) continue;
    for (const card of pile.cards) {
      if (typeof card.id !== "number") continue;
      lookup[card.id] = { rank: card.rank, suit: card.suit };
    }
  }
  return lookup;
}

function pileCards(pile?: ValidationPileSummary | null): PlayedCard[] {
  if (!pile || !pile.cards) return [];
  return pile.cards
    .map((c) => {
      if (
        typeof c.id !== "number" ||
        typeof c.rank !== "string" ||
        typeof c.suit !== "string"
      ) {
        return null;
      }
      const rank = c.rank as Rank;
      const suit = c.suit as Suit;
      return { cardId: c.id, player: pile.ownerId ?? "", suit, rank };
    })
    .filter((c): c is PlayedCard => Boolean(c && c.rank && c.suit));
}

function beats(
  card: PlayedCard,
  best: PlayedCard,
  trumpSuit: Suit | null
): boolean {
  if (card.suit === best.suit) {
    return rankValueForTrick(card.rank) > rankValueForTrick(best.rank);
  }
  return trumpSuit !== null && card.suit === trumpSuit;
}

/**
 * Follow suit; void, play a trump; and among those, beat the highest card
 * in the trick if any of them can, even when partner holds the trick.
 */
function allowedCardsForPlay(
  hand: PlayedCard[],
  trick: PlayedCard[],
  leadSuit: Suit | null,
  trumpSuit: Suit | null
): PlayedCard[] {
  if (trick.length === 0) {
    return hand;
  }

  const lead = leadSuit ?? trick[0]?.suit ?? null;
  const leadSuitCards = lead ? hand.filter((c) => c.suit === lead) : [];
  const trumps = trumpSuit ? hand.filter((c) => c.suit === trumpSuit) : [];
  const bySuit =
    leadSuitCards.length > 0 ? leadSuitCards : trumps.length > 0 ? trumps : [];
  if (bySuit.length === 0) return hand;

  const best = plainTrickWinner(trick, rankValueForTrick, trumpSuit);
  const beaters = best
    ? bySuit.filter((c) => beats(c, best, trumpSuit))
    : bySuit;
  return beaters.length > 0 ? beaters : bySuit;
}

function sideWonSize(projected: ProjectedPiles, side: Partnership): number {
  return SIDE_SEATS[side].reduce(
    (sum, seat) => sum + (projected[wonPileOf(seat)]?.size ?? 0),
    0
  );
}

function calculateCardPoints(
  projected: ProjectedPiles,
  rankLookup: Record<number, { rank: string; suit: string }>
): Record<Partnership, number> {
  const totals: Record<Partnership, number> = { NS: 0, EW: 0 };
  for (const team of ["NS", "EW"] as Partnership[]) {
    const ids = SIDE_SEATS[team].flatMap(
      (seat) => projected[wonPileOf(seat)]?.cardIds ?? []
    );
    for (const id of ids) {
      const info = rankLookup[id];
      if (!info) continue;
      totals[team] += cardPointValue(info.rank);
    }
  }

  return totals;
}

function marriagePointsOf(
  rulesState: MarjapussiRulesState,
  team: Partnership
): number {
  return rulesState.marriages
    .filter((m) => m.team === team)
    .reduce((sum, m) => sum + m.points, 0);
}

function suitsDeclaredByAny(rulesState: MarjapussiRulesState): Set<Suit> {
  return new Set(rulesState.marriages.map((m) => m.suit));
}

function hasFullMarriage(hand: PlayedCard[], suit: Suit): boolean {
  const ranks = hand.filter((c) => c.suit === suit).map((c) => c.rank);
  return ranks.includes("K") && ranks.includes("Q");
}

/** The King or Queen of `suit` the hand holds alone, if exactly one. */
function loneHalf(hand: PlayedCard[], suit: Suit): "K" | "Q" | null {
  const ranks = hand.filter((c) => c.suit === suit).map((c) => c.rank);
  const king = ranks.includes("K");
  const queen = ranks.includes("Q");
  if (king === queen) return null;
  return king ? "K" : "Q";
}

function handOf(state: ValidationState, seat: string): PlayedCard[] {
  return pileCards(state.piles[`${seat}-hand`]);
}

/** Undeclared suits in which `seat` holds King and Queen. */
function marriageSuitsOf(
  state: ValidationState,
  rulesState: MarjapussiRulesState,
  seat: string
): Suit[] {
  const declared = suitsDeclaredByAny(rulesState);
  const hand = handOf(state, seat);
  return SUITS.filter((s) => !declared.has(s) && hasFullMarriage(hand, s));
}

function recordMarriage(
  rulesState: MarjapussiRulesState,
  suit: Suit,
  team: Partnership
): MarjapussiRulesState {
  const setsTrumps = rulesState.trumpSuit === null;
  return {
    ...rulesState,
    trumpSuit: setsTrumps ? suit : rulesState.trumpSuit,
    marriages: [
      ...rulesState.marriages,
      { suit, team, points: setsTrumps ? 2 : 1 },
    ],
  };
}

function parseSuit(action: string, prefix: string): Suit | null {
  const suit = action.slice(prefix.length);
  return SUITS.includes(suit as Suit) ? (suit as Suit) : null;
}

function candidateActions(): string[] {
  return [
    ...SUITS.map((s) => DECLARE_SELF + s),
    ASK_MARRIAGE,
    ...SUITS.map((s) => ASK_HALF + s),
    ...SUITS.map((s) => ANSWER_MARRIAGE + s),
  ];
}

function actionLabel(action: string): Text {
  if (action === ASK_MARRIAGE) return phrase("Ask partner for a marriage");
  const suitOf = (prefix: string) => getSuitSymbol(action.slice(prefix.length));
  if (action.startsWith(DECLARE_SELF)) {
    return phrase("Declare marriage ({suit})", { suit: suitOf(DECLARE_SELF) });
  }
  if (action.startsWith(ASK_HALF)) {
    return phrase("Ask partner for the other half ({suit})", {
      suit: suitOf(ASK_HALF),
    });
  }
  if (action.startsWith(ANSWER_MARRIAGE)) {
    return phrase("Announce the {suit} marriage", {
      suit: suitOf(ANSWER_MARRIAGE),
    });
  }
  return action;
}

function deriveActions(state: ValidationState): ActionGrid {
  const player = state.currentPlayer;
  const empty = { rows: 0, cols: 0, cells: [] };
  if (!player) return empty;
  const legal = candidateActions().filter(
    (action) =>
      marjapussiRuleModule.validate(state, {
        type: "action",
        gameId: state.gameId,
        playerId: player,
        action,
      }).valid
  );
  if (legal.length === 0) return empty;

  const cells: ActionCell[] = legal.map((action, i) => ({
    id: action,
    label: actionLabel(action),
    enabled: true,
    row: Math.floor(i / 2),
    col: i % 2,
  }));
  return {
    rows: Math.ceil(cells.length / 2),
    cols: 2,
    cells,
  };
}

function deriveScoreboards(
  state: ValidationState,
  rulesState: MarjapussiRulesState
): Scoreboard[] {
  const projected = projectPilesAfterEvents(state, []);
  const rankLookup = buildRankLookup(state);
  const cardPoints = calculateCardPoints(projected, rankLookup);
  const tricks: Record<Partnership, number> = {
    NS: Math.floor(sideWonSize(projected, "NS") / 4),
    EW: Math.floor(sideWonSize(projected, "EW") / 4),
  };

  const marriageSummary = (team: Partnership): string => {
    const entries = rulesState.marriages.filter((m) => m.team === team);
    if (entries.length === 0) return "-";
    return entries
      .map((m) => `${getSuitSymbol(m.suit)} (+${m.points})`)
      .join(", ");
  };

  const teamLabel = (team: Partnership): Text => {
    const [a, b] = SIDE_SEATS[team];
    return phrase("Team {team} ({a}, {b})", {
      team,
      a: seatRef(a),
      b: seatRef(b),
    });
  };

  const cells: Scoreboard["cells"] = [
    { row: 0, col: 0, text: phrase("Team"), role: "header", align: "left" },
    {
      row: 0,
      col: 1,
      text: phrase("Game pts"),
      role: "header",
      align: "right",
    },
    {
      row: 0,
      col: 2,
      text: phrase("Card pts"),
      role: "header",
      align: "right",
    },
    {
      row: 0,
      col: 3,
      text: phrase("Marriages"),
      role: "header",
      align: "left",
    },
  ];
  (["NS", "EW"] as Partnership[]).forEach((team, i) => {
    const row = i + 1;
    cells.push(
      { row, col: 0, text: teamLabel(team), role: "header", align: "left" },
      {
        row,
        col: 1,
        text: String(rulesState.gamePoints[team] ?? 0),
        align: "right",
      },
      { row, col: 2, text: String(cardPoints[team]), align: "right" },
      { row, col: 3, text: marriageSummary(team), align: "left" }
    );
  });

  const metaRow = 3;
  const trumpLabel: Text = rulesState.trumpSuit
    ? getSuitSymbol(rulesState.trumpSuit)
    : phrase("None");
  const trickLabel =
    rulesState.phase === "setup" ? "-" : String(rulesState.trickNumber);
  const dealLabel =
    rulesState.dealNumber > 0 ? String(rulesState.dealNumber) : "-";

  cells.push(
    {
      row: metaRow,
      col: 0,
      text: phrase("Deal: {deal}", { deal: dealLabel }),
      align: "left",
    },
    {
      row: metaRow,
      col: 1,
      text: phrase("Trick: {trick}", { trick: trickLabel }),
      align: "left",
    },
    {
      row: metaRow,
      col: 2,
      text: phrase("Trumps: {trump}", { trump: trumpLabel }),
      align: "left",
    },
    {
      row: metaRow,
      col: 3,
      text: phrase("Tricks NS/EW: {ns}/{ew}", { ns: tricks.NS, ew: tricks.EW }),
      align: "right",
    }
  );

  return [
    {
      id: "marjapussi-main",
      title: phrase("Marjapussi"),
      rows: metaRow + 1,
      cols: 4,
      cells,
    },
  ];
}

function buildDeal(
  state: ValidationState,
  rulesState: MarjapussiRulesState
): {
  events: EngineEvent[];
  nextRulesState: MarjapussiRulesState;
  nextPlayer: string;
} {
  const nextDealNumber = rulesState.dealNumber + 1;

  const events: EngineEvent[] = gatherAllCards(state);
  const shuffled = shuffleAllCards(state, nextDealNumber, "MARJAPUSSI");
  const { events: dealEvents } = distributeRoundRobin(
    shuffled,
    PLAYERS.map((p) => `${p}-hand`),
    9
  );
  events.push(...dealEvents);

  const dealerIndex =
    rulesState.dealerIndex ??
    stringToSeed(state.seed || "MARJAPUSSI") % PLAYERS.length;
  const leader = PLAYERS[(dealerIndex + 1) % PLAYERS.length];

  const nextRulesState: MarjapussiRulesState = {
    ...rulesState,
    hasDealt: true,
    phase: "play",
    dealNumber: nextDealNumber,
    dealerIndex,
    trickNumber: 1,
    trickLeader: leader,
    currentTrick: { cards: [], leadSuit: null },
    trumpSuit: null,
    marriages: [],
    broken: NO_BROKEN,
    pendingAsk: null,
    lastTrickWinner: null,
    canDeclare: false,
  };

  return { events, nextRulesState, nextPlayer: leader };
}

function gamePointsText(n: number): Text {
  return n === 1
    ? phrase("{n} game point", { n })
    : phrase("{n} game points", { n });
}

function finishHand(
  state: ValidationState,
  rulesState: MarjapussiRulesState,
  engineEvents: EngineEvent[],
  lastTrickWinner: string
): {
  nextRulesState: MarjapussiRulesState;
  announcements: Text[];
  end: EngineEvent | null;
  nextPlayer: string | null;
} {
  const rankLookup = buildRankLookup(state);
  const projected = projectPilesAfterEvents(state, engineEvents);
  const cardPoints = calculateCardPoints(projected, rankLookup);

  const handPoints: Record<Partnership, number> = {
    NS: marriagePointsOf(rulesState, "NS"),
    EW: marriagePointsOf(rulesState, "EW"),
  };
  handPoints[partnershipFor(lastTrickWinner)] += 1;
  if (cardPoints.NS > cardPoints.EW) handPoints.NS += 1;
  else if (cardPoints.EW > cardPoints.NS) handPoints.EW += 1;

  const announcements: Text[] = [];
  const nextGamePoints = { ...rulesState.gamePoints };
  for (const team of ["NS", "EW"] as Partnership[]) {
    const tricksWon = Math.floor(sideWonSize(projected, team) / 4);
    let total = (nextGamePoints[team] ?? 0) + handPoints[team];
    if (tricksWon === 0) {
      total = 0;
      announcements.push(
        phrase("{team} took no trick: its score drops to 0.", {
          team: teamName(team),
        })
      );
    } else if (total > TARGET) {
      total = OVER_TARGET_SCORE;
      announcements.push(
        phrase("{team} went over 10: its score drops to 7.", {
          team: teamName(team),
        })
      );
    }
    nextGamePoints[team] = total;
  }

  const atTarget = (["NS", "EW"] as Partnership[]).filter(
    (team) => nextGamePoints[team] === TARGET
  );
  let end: EngineEvent | null = null;
  if (atTarget.length === 2) {
    end = { type: "set-winner", winner: null, outcome: { kind: "tie" } };
  } else if (atTarget.length === 1) {
    end = {
      type: "set-winner",
      winner: english(teamName(atTarget[0])),
      outcome: {
        kind: "won",
        winners: atTarget[0] === "NS" ? ["N", "S"] : ["E", "W"],
      },
    };
  }

  const dealerIndex = rulesState.dealerIndex ?? 0;
  const updated: MarjapussiRulesState = {
    ...rulesState,
    hasDealt: false,
    phase: end ? "game-over" : "setup",
    trumpSuit: null,
    marriages: [],
    broken: NO_BROKEN,
    pendingAsk: null,
    currentTrick: { cards: [], leadSuit: null },
    trickLeader: null,
    trickNumber: 1,
    lastTrickWinner,
    canDeclare: false,
    gamePoints: nextGamePoints,
    dealerIndex: (dealerIndex + 1) % PLAYERS.length,
    result: phrase(
      "Hand {hand}: Team NS {ns} ({nsCards} card points), Team EW {ew} ({ewCards} card points).",
      {
        hand: rulesState.dealNumber,
        ns: gamePointsText(handPoints.NS),
        nsCards: cardPoints.NS,
        ew: gamePointsText(handPoints.EW),
        ewCards: cardPoints.EW,
      }
    ),
  };

  const nextPlayer = end ? null : PLAYERS[updated.dealerIndex ?? 0];
  return { nextRulesState: updated, announcements, end, nextPlayer };
}

function refuse(reason: Text): ValidationResult {
  return { valid: false, reason, engineEvents: [] };
}

function announce(text: Text): EngineEvent {
  return { type: "announce", text, anchor: { type: "screen" } };
}

/** Partner names one of their marriages after an ask. */
function validateAnswer(
  state: ValidationState,
  rulesState: MarjapussiRulesState,
  playerId: string,
  action: string
): ValidationResult {
  const pending = rulesState.pendingAsk;
  if (!pending) return refuse(phrase("That isn't possible right now."));
  if (!action.startsWith(ANSWER_MARRIAGE)) {
    return refuse(phrase("Name the suit of your marriage first."));
  }
  const suit = parseSuit(action, ANSWER_MARRIAGE);
  if (!suit) return refuse(phrase("Choose one of the four suits."));
  if (!marriageSuitsOf(state, rulesState, playerId).includes(suit)) {
    return refuse(
      phrase("You need both the King and the Queen of {suit} to declare it.", {
        suit: getSuitSymbol(suit),
      })
    );
  }
  const next: MarjapussiRulesState = {
    ...recordMarriage(rulesState, suit, partnershipFor(playerId)),
    broken: { ...rulesState.broken, [pending.asker]: true },
    pendingAsk: null,
  };
  return {
    valid: true,
    engineEvents: [
      announce(
        phrase("{player} declares the {suit} marriage", {
          player: seatRef(playerId),
          suit: getSuitSymbol(suit),
        })
      ),
      { type: "set-current-player", player: pending.asker },
      { type: "set-rules-state", rulesState: next },
    ],
  };
}

/** The trick winner's one attempt to declare before leading. */
function validateDeclaration(
  state: ValidationState,
  rulesState: MarjapussiRulesState,
  playerId: string,
  action: string
): ValidationResult {
  if (action.startsWith(ANSWER_MARRIAGE)) {
    return refuse(phrase("That isn't possible right now."));
  }
  if (!rulesState.canDeclare || rulesState.currentTrick.cards.length !== 0) {
    return refuse(
      phrase(
        "Only the winner of the last trick may make one attempt to declare, before leading."
      )
    );
  }

  const team = partnershipFor(playerId);
  const partner = partnerOf(playerId);
  const declared = suitsDeclaredByAny(rulesState);
  const events: EngineEvent[] = [];
  let next: MarjapussiRulesState = { ...rulesState, canDeclare: false };
  let nextPlayer: string | null = null;

  const suitFrom = (prefix: string): Suit | Text => {
    const suit = parseSuit(action, prefix);
    if (!suit) return phrase("Choose one of the four suits.");
    if (declared.has(suit)) {
      return phrase("The {suit} marriage has already been declared.", {
        suit: getSuitSymbol(suit),
      });
    }
    return suit;
  };
  const isSuit = (value: Suit | Text): value is Suit =>
    typeof value === "string" && SUITS.includes(value as Suit);

  if (action.startsWith(DECLARE_SELF)) {
    const suit = suitFrom(DECLARE_SELF);
    if (!isSuit(suit)) return refuse(suit);
    if (rulesState.broken[playerId]) {
      return refuse(
        phrase("Your marriages are broken: you can no longer declare them.")
      );
    }
    if (!hasFullMarriage(handOf(state, playerId), suit)) {
      return refuse(
        phrase(
          "You need both the King and the Queen of {suit} to declare it.",
          {
            suit: getSuitSymbol(suit),
          }
        )
      );
    }
    next = recordMarriage(next, suit, team);
    events.push(
      announce(
        phrase("{player} declares the {suit} marriage", {
          player: seatRef(playerId),
          suit: getSuitSymbol(suit),
        })
      )
    );
  } else if (action === ASK_MARRIAGE) {
    if (rulesState.broken[partner]) {
      return refuse(
        phrase("Your partner's marriages are broken: you can't ask for one.")
      );
    }
    if (declared.size === SUITS.length) {
      return refuse(phrase("That isn't possible right now."));
    }
    events.push(
      announce(
        phrase("{player} asks partner for a marriage", {
          player: seatRef(playerId),
        })
      )
    );
    const suits = marriageSuitsOf(state, rulesState, partner);
    if (suits.length === 0) {
      events.push(
        announce(
          phrase("{player} has no marriage", { player: seatRef(partner) })
        )
      );
    } else if (suits.length === 1) {
      next = recordMarriage(next, suits[0], team);
      next.broken = { ...next.broken, [playerId]: true };
      events.push(
        announce(
          phrase("{player} declares the {suit} marriage", {
            player: seatRef(partner),
            suit: getSuitSymbol(suits[0]),
          })
        )
      );
    } else {
      next.pendingAsk = { asker: playerId };
      nextPlayer = partner;
    }
  } else if (action.startsWith(ASK_HALF)) {
    const suit = suitFrom(ASK_HALF);
    if (!isSuit(suit)) return refuse(suit);
    const half = loneHalf(handOf(state, playerId), suit);
    if (!half) {
      return refuse(
        phrase(
          "Ask for the other half only when you hold the King or the Queen of {suit}, not both.",
          { suit: getSuitSymbol(suit) }
        )
      );
    }
    const other = half === "K" ? "Q" : "K";
    const params = { player: seatRef(partner), suit: getSuitSymbol(suit) };
    events.push(
      announce(
        phrase("{player} asks partner for the other half of {suit}", {
          player: seatRef(playerId),
          suit: getSuitSymbol(suit),
        })
      )
    );
    if (
      handOf(state, partner).some((c) => c.suit === suit && c.rank === other)
    ) {
      next = recordMarriage(next, suit, team);
      next.broken = { ...next.broken, [playerId]: true, [partner]: true };
      events.push(
        announce(phrase("{player} has the other half of {suit}", params))
      );
    } else {
      events.push(
        announce(
          phrase("{player} doesn't have the other half of {suit}", params)
        )
      );
    }
  } else {
    return refuse(phrase("That isn't possible right now."));
  }

  if (nextPlayer) {
    events.push({ type: "set-current-player", player: nextPlayer });
  }
  events.push({ type: "set-rules-state", rulesState: next });
  return { valid: true, engineEvents: events };
}

const marjapussiRuleModule: GameRuleModule = {
  evaluateForSeat(state, seat) {
    const rulesState = getRulesState(state.rulesState);
    const inHand = rulesState.phase === "play" && rulesState.hasDealt;
    // Game points, plus the hand's marriages and card points so far, where
    // a lead of 60 card points is about the majority point.
    const worth = (side: Partnership) => {
      let handPoints = 0;
      if (inHand) {
        handPoints = marriagePointsOf(rulesState, side);
        let cards = 0;
        for (const pid of SIDE_SEATS[side]) {
          for (const card of cardsOf(state, wonPileOf(pid))) {
            cards += cardPointValue(card.rank);
          }
        }
        handPoints += cards / 60;
      }
      return (rulesState.gamePoints[side] ?? 0) + handPoints;
    };
    const mine = partnershipFor(seat);
    const lead = worth(mine) - worth(mine === "NS" ? "EW" : "NS");
    return standingFromLead(lead, 1.5);
  },

  deriveSeatStatusForView(gameState) {
    const { gamePoints } = getRulesState(gameState.rulesState);
    return seatNotes(
      gameState.players.map((player) => player.id),
      (seatId) => points(gamePoints[partnershipFor(seatId)] ?? 0)
    );
  },

  listLegalIntentsForPlayer(
    state: ValidationState,
    playerId: string
  ): ClientIntent[] {
    const rulesState = getRulesState(state.rulesState);
    const gameId = state.gameId;

    if (state.winner || rulesState.phase === "game-over") {
      return [];
    }

    const candidates: ClientIntent[] = [];

    if (!rulesState.hasDealt) {
      candidates.push({
        type: "action",
        gameId,
        playerId,
        action: "start-game",
      });
    } else {
      const hand = state.piles[`${playerId}-hand`];
      for (const card of hand?.cards ?? []) {
        candidates.push({
          type: "move",
          gameId,
          playerId,
          fromPileId: `${playerId}-hand`,
          toPileId: "trick",
          cardId: card.id,
        });
      }
      for (const action of candidateActions()) {
        candidates.push({ type: "action", gameId, playerId, action });
      }
    }

    return candidates.filter((c) => this.validate(state, c).valid);
  },

  deriveDisplay(state: ValidationState) {
    const rulesState = getRulesState(state.rulesState);
    const playing =
      !state.winner && rulesState.phase === "play" && rulesState.hasDealt;
    return {
      actions: playing ? deriveActions(state) : { rows: 0, cols: 0, cells: [] },
      scoreboards: deriveScoreboards(state, rulesState),
    };
  },

  validate(state: ValidationState, intent: ClientIntent): ValidationResult {
    const rulesState = getRulesState(state.rulesState);
    const engineEvents: EngineEvent[] = [];

    if (state.winner || rulesState.phase === "game-over") {
      return refuse(phrase("The game is over."));
    }

    if (intent.type === "action" && intent.action === "start-game") {
      if (rulesState.hasDealt && rulesState.phase === "play") {
        return refuse(phrase("This hand is still being played."));
      }

      const dealResult = buildDeal(state, rulesState);
      engineEvents.push(...dealResult.events);
      engineEvents.push({
        type: "set-current-player",
        player: dealResult.nextPlayer,
      });
      engineEvents.push({
        type: "set-rules-state",
        rulesState: dealResult.nextRulesState,
      });

      return { valid: true, engineEvents };
    }

    if (!rulesState.hasDealt || rulesState.phase !== "play") {
      return refuse(phrase("Deal the cards first."));
    }

    if (
      !intent.playerId ||
      !PLAYERS.includes(intent.playerId as (typeof PLAYERS)[number])
    ) {
      return refuse(phrase("You aren't playing in this game."));
    }

    const playerId = intent.playerId;
    if (state.currentPlayer !== playerId) {
      return refuse(
        phrase("It's {player}'s turn.", {
          player: state.currentPlayer ? seatRef(state.currentPlayer) : "-",
        })
      );
    }

    if (intent.type === "action") {
      return rulesState.pendingAsk
        ? validateAnswer(state, rulesState, playerId, intent.action)
        : validateDeclaration(state, rulesState, playerId, intent.action);
    }

    if (intent.type !== "move") {
      return refuse(phrase("Play a card from your hand to the trick."));
    }
    if (rulesState.pendingAsk) {
      return refuse(phrase("Name the suit of your marriage first."));
    }

    const fromPileId = `${playerId}-hand`;
    if (intent.fromPileId !== fromPileId || intent.toPileId !== "trick") {
      return refuse(phrase("Play a card from your hand to the trick."));
    }

    const handPile = state.piles[fromPileId];
    if (!handPile || !handPile.cards) {
      return refuse(phrase("That isn't possible right now."));
    }

    if (intent.cardId === undefined) {
      return refuse(phrase("Choose a card from your hand."));
    }

    // Engine guarantees card exists in source pile
    const played = handPile.cards.find((c) => c.id === intent.cardId)!;

    const handCards = pileCards(handPile);
    const lead =
      rulesState.currentTrick.leadSuit ??
      rulesState.currentTrick.cards[0]?.suit ??
      null;
    const leadSuitCards = lead ? handCards.filter((c) => c.suit === lead) : [];
    const trumps = rulesState.trumpSuit
      ? handCards.filter((c) => c.suit === rulesState.trumpSuit)
      : [];

    if (leadSuitCards.length > 0 && played.suit !== lead && lead !== null) {
      return refuse(
        phrase("Follow suit: play a {suit}.", { suit: getSuitSymbol(lead) })
      );
    }

    if (
      lead !== null &&
      leadSuitCards.length === 0 &&
      trumps.length > 0 &&
      played.suit !== rulesState.trumpSuit &&
      rulesState.trumpSuit !== null
    ) {
      return refuse(
        phrase("You have no {lead}, so you must play a trump ({trump}).", {
          lead: getSuitSymbol(lead),
          trump: getSuitSymbol(rulesState.trumpSuit),
        })
      );
    }

    const allowedCards = allowedCardsForPlay(
      handCards,
      rulesState.currentTrick.cards,
      rulesState.currentTrick.leadSuit,
      rulesState.trumpSuit
    );
    if (!allowedCards.some((c) => c.cardId === intent.cardId)) {
      return refuse(
        phrase("You must beat the highest card in the trick if you can.")
      );
    }

    const playedCard: PlayedCard = {
      cardId: intent.cardId,
      player: playerId,
      suit: played.suit as Suit,
      rank: played.rank as Rank,
    };

    engineEvents.push({
      type: "move-cards",
      fromPileId,
      toPileId: "trick",
      cardIds: [intent.cardId],
    });

    let nextRulesState: MarjapussiRulesState = {
      ...rulesState,
      currentTrick: {
        cards: [...rulesState.currentTrick.cards, playedCard],
        leadSuit: rulesState.currentTrick.leadSuit ?? (played.suit as Suit),
      },
      canDeclare: false,
    };
    engineEvents.push(
      trickCaption(
        state,
        "trick",
        nextRulesState.currentTrick.cards.map((card) => card.player)
      )
    );

    let nextPlayer: string | null = null;
    const trickIsComplete =
      nextRulesState.currentTrick.cards.length === PLAYERS.length;

    if (!trickIsComplete) {
      nextPlayer = nextPlayerId(playerId);
      engineEvents.push({ type: "set-current-player", player: nextPlayer });
    } else {
      const winner = plainTrickWinner(
        nextRulesState.currentTrick.cards,
        rankValueForTrick,
        nextRulesState.trumpSuit
      );
      if (!winner) {
        return refuse("Could not determine trick winner.");
      }
      const targetPile = wonPileOf(winner.player);
      const trickCardIds = nextRulesState.currentTrick.cards.map(
        (c) => c.cardId
      );

      engineEvents.push({
        type: "announce",
        text: phrase("{player} takes the trick", {
          player: seatRef(winner.player),
        }),
        anchor: { type: "pile", pileId: "trick" },
      });

      engineEvents.push(
        ...collectTrick({
          state,
          toPileId: targetPile,
          cardIds: trickCardIds,
          captioned: true,
          trickPileId: "trick",
        })
      );

      const isLastTrick = rulesState.trickNumber >= 9;
      if (isLastTrick) {
        const finish = finishHand(
          state,
          nextRulesState,
          engineEvents,
          winner.player
        );
        nextRulesState = finish.nextRulesState;
        nextPlayer = finish.nextPlayer;
        engineEvents.push(...finish.announcements.map(announce));
        if (finish.end) engineEvents.push(finish.end);
        engineEvents.push({ type: "set-current-player", player: nextPlayer });
      } else {
        nextRulesState = {
          ...nextRulesState,
          currentTrick: { cards: [], leadSuit: null },
          trickLeader: winner.player,
          trickNumber: rulesState.trickNumber + 1,
          canDeclare: true,
          lastTrickWinner: winner.player,
        };
        nextPlayer = winner.player;
        engineEvents.push({ type: "set-current-player", player: nextPlayer });
      }
    }

    engineEvents.push({ type: "set-rules-state", rulesState: nextRulesState });

    return { valid: true, engineEvents };
  },
};

export const marjapussiPlugin: GamePlugin = {
  id: "marjapussi",
  ruleModule: marjapussiRuleModule,
  validationHints: {
    sharedPileIds: ["deck", "trick", ...["N", "E", "S", "W"].map(wonPileOf)],
    isPileAlwaysVisibleToRules: (pileId: string) =>
      pileId.endsWith("-hand") || pileId === "deck",
  } satisfies ValidationHints,
};

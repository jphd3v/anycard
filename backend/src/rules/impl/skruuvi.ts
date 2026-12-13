import { isOver } from "../../../../shared/outcome.js";
import type { GamePlugin, GameRuleModule } from "../interface.js";
import type { ValidationState } from "../../validation-state.js";
import type {
  ActionCell,
  ActionGrid,
  ClientIntent,
  Scoreboard,
  ScoreboardCell,
} from "../../../../shared/schemas.js";
import type {
  EngineEvent,
  ValidationResult,
} from "../../../../shared/validation.js";
import { getSuitSymbol } from "../../util/card-notation.js";
import {
  distributeRoundRobin,
  gatherAllCards,
  shuffleAllCards,
} from "../util/dealing.js";
import {
  READY_ACTION,
  emptyReady,
  pressReady,
  readyInBar,
  readyGrid,
} from "../util/ready.js";
import { points, seatNotes } from "../util/seat-status.js";
import { standingFromLead } from "../util/standing.js";
import {
  phrase,
  seatRef,
  seatText,
  type Phrase,
  type Text,
} from "../../../../shared/phrase.js";
import { clearTrickCaption, trickCaption } from "../util/tricks.js";

const SEATS = ["N", "E", "S", "W"] as const;
const TOTAL_DEALS = 24;

type Seat = (typeof SEATS)[number];
type Partnership = "NS" | "EW";
type GameMode = "kitty" | "kotka";
type Denomination =
  "misere" | "spades" | "clubs" | "diamonds" | "hearts" | "grand";

type SkruuviPhase =
  | "setup"
  | "auction"
  | "kitty-bidder-pass4"
  | "kitty-partner-distribute3"
  | "kotka-pass4-out"
  | "kotka-pass4-back"
  | "extended-bidding"
  | "defender-exchange-out"
  | "defender-exchange-back"
  | "doubling-def-left"
  | "doubling-def-right"
  | "redouble-first"
  | "redouble-second"
  | "all-pass-exchange"
  | "all-pass-doubling"
  | "all-pass-redouble-first"
  | "all-pass-redouble-second"
  | "ready-auction"
  | "ready-kitty"
  | "ready-contract"
  | "play";

interface Bid {
  level: number;
  denomination: Denomination;
  bidder: Seat;
}

interface Contract {
  level: number;
  denomination: Denomination;
  declarer: Seat | null;
  side: Partnership | null;
  multiplier: 1 | 2 | 3;
  doubledBy: Seat | null;
  redoubledBy: Seat | null;
  allPass: boolean;
}

interface TrickCard {
  cardId: number;
  player: Seat;
  rank: string;
  suit: string;
}

interface RoundStats {
  trickNumber: number;
  currentTrick: TrickCard[];
  tricksNS: number;
  tricksEW: number;
  acePenaltyNS: number;
  acePenaltyEW: number;
  allPassTrickPenaltyNS: number;
  allPassTrickPenaltyEW: number;
}

interface SkruuviRulesState {
  phase: SkruuviPhase;
  hasDealt: boolean;
  dealNumber: number;
  dealer: Seat;
  mode: GameMode | null;
  scores: Record<Seat, number>;
  lastDealDelta: Record<Seat, number>;
  result: Text | null;
  recap: Text[];
  auction: {
    history: Array<{ player: Seat; call: string }>;
    highestBid: Bid | null;
    consecutivePasses: number;
    totalCalls: number;
    /** The level of the main players' first bid in the auction, set when it ends. */
    mainFirstBidLevel: number | null;
  };
  mainPlayers: {
    bidder: Seat;
    partner: Seat;
  } | null;
  contract: Contract | null;
  round: RoundStats;
  exchange: {
    bidderPassedCount: number;
    partnerGivenTo: Seat[];
    kotkaOutCount: number;
    kotkaBackCount: number;
    allPassExchangeIndex: number;
  };
  allPassDoublingPasses: number;
  ready?: Record<string, boolean>;
  readyLeader?: Seat;
}

const RANK_VALUE: Record<string, number> = {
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

const DENOM_ORDER_KITTY: Denomination[] = [
  "misere",
  "spades",
  "clubs",
  "diamonds",
  "hearts",
  "grand",
];

const DENOM_ORDER_KOTKA: Denomination[] = [
  "spades",
  "clubs",
  "diamonds",
  "hearts",
  "misere",
  "grand",
];

function isSeat(playerId: string): playerId is Seat {
  return SEATS.includes(playerId as Seat);
}

/**
 * The seats clockwise round the table in each set of 8 deals. Partners sit
 * opposite, so play alternates between the sides. Between sets North keeps
 * its place and the other three move one place clockwise, so each player
 * partners every other player for one set.
 */
const SET_SEAT_ORDERS: readonly (readonly Seat[])[] = [
  ["N", "E", "S", "W"],
  ["N", "W", "E", "S"],
  ["N", "S", "W", "E"],
];

function normalSessionIndexForDeal(dealNumber: number): number {
  if (dealNumber <= 0) return 0;
  return Math.min(2, Math.floor((dealNumber - 1) / 8));
}

function seatOrderForDeal(dealNumber: number): readonly Seat[] {
  return SET_SEAT_ORDERS[normalSessionIndexForDeal(dealNumber)];
}

function seatAcross(dealNumber: number, seat: Seat, steps: number): Seat {
  const order = seatOrderForDeal(dealNumber);
  return order[(order.indexOf(seat) + steps) % order.length];
}

/** The seat on `seat`'s left, next to play, in deal `dealNumber`'s seating. */
function nextSeat(dealNumber: number, seat: Seat): Seat {
  return seatAcross(dealNumber, seat, 1);
}

function prevSeat(dealNumber: number, seat: Seat): Seat {
  return seatAcross(dealNumber, seat, 3);
}

function partnerOfForDeal(dealNumber: number, seat: Seat): Seat {
  return seatAcross(dealNumber, seat, 2);
}

/** At the first deal of sets 2 and 3, who moved and who now partners whom. */
function seatChangeText(dealNumber: number): Text | null {
  if (dealNumber <= 1 || (dealNumber - 1) % 8 !== 0) return null;
  const [a, b, c, d] = seatOrderForDeal(dealNumber);
  return phrase(
    "Set {set}: players change seats. Partners now: {a} and {c}, {b} and {d}.",
    {
      set: normalSessionIndexForDeal(dealNumber) + 1,
      a: seatRef(a),
      b: seatRef(b),
      c: seatRef(c),
      d: seatRef(d),
    }
  );
}

function sideOfForDeal(dealNumber: number, seat: Seat): Partnership {
  const teamA = new Set<Seat>(["N", partnerOfForDeal(dealNumber, "N")]);
  return teamA.has(seat) ? "NS" : "EW";
}

function seatsForSide(dealNumber: number, side: Partnership): Seat[] {
  return SEATS.filter((seat) => sideOfForDeal(dealNumber, seat) === side);
}

/** The declarer's opponents, the one on the declarer's left first. */
function defendersClockwiseFrom(
  dealNumber: number,
  declarer: Seat
): [Seat, Seat] {
  return [nextSeat(dealNumber, declarer), prevSeat(dealNumber, declarer)];
}

function nextMainClockwiseFrom(
  dealNumber: number,
  start: Seat,
  bidder: Seat,
  partner: Seat
): Seat | null {
  let cursor = nextSeat(dealNumber, start);
  for (let i = 0; i < 4; i++) {
    if (cursor === bidder || cursor === partner) return cursor;
    cursor = nextSeat(dealNumber, cursor);
  }
  return null;
}

function contractMinLevel(mode: GameMode): number {
  return mode === "kitty" ? 5 : 6;
}

function modeForDeal(dealNumber: number): GameMode {
  const positionInSet = ((dealNumber - 1) % 8) + 1;
  return positionInSet <= 4 ? "kitty" : "kotka";
}

function buildEmptyRound(): RoundStats {
  return {
    trickNumber: 1,
    currentTrick: [],
    tricksNS: 0,
    tricksEW: 0,
    acePenaltyNS: 0,
    acePenaltyEW: 0,
    allPassTrickPenaltyNS: 0,
    allPassTrickPenaltyEW: 0,
  };
}

function buildBaseRulesState(): SkruuviRulesState {
  return {
    phase: "setup",
    hasDealt: false,
    dealNumber: 0,
    dealer: "N",
    mode: null,
    scores: { N: 0, E: 0, S: 0, W: 0 },
    lastDealDelta: { N: 0, E: 0, S: 0, W: 0 },
    result: null,
    recap: [],
    auction: {
      history: [],
      highestBid: null,
      consecutivePasses: 0,
      totalCalls: 0,
      mainFirstBidLevel: null,
    },
    mainPlayers: null,
    contract: null,
    round: buildEmptyRound(),
    exchange: {
      bidderPassedCount: 0,
      partnerGivenTo: [],
      kotkaOutCount: 0,
      kotkaBackCount: 0,
      allPassExchangeIndex: 0,
    },
    allPassDoublingPasses: 0,
  };
}

function getRulesState(raw: unknown): SkruuviRulesState {
  const base = buildBaseRulesState();
  if (!raw || typeof raw !== "object") return base;
  const obj = raw as Partial<SkruuviRulesState>;
  return {
    ...base,
    ...obj,
    scores: { ...base.scores, ...(obj.scores ?? {}) },
    lastDealDelta: { ...base.lastDealDelta, ...(obj.lastDealDelta ?? {}) },
    auction: { ...base.auction, ...(obj.auction ?? {}) },
    round: { ...base.round, ...(obj.round ?? {}) },
    exchange: { ...base.exchange, ...(obj.exchange ?? {}) },
    recap: Array.isArray(obj.recap) ? obj.recap : base.recap,
  };
}

function denominationOrder(mode: GameMode): Denomination[] {
  return mode === "kitty" ? DENOM_ORDER_KITTY : DENOM_ORDER_KOTKA;
}

function denominationLabel(denomination: Denomination): Text {
  if (denomination === "grand") return phrase("Grand");
  if (denomination === "misere") return phrase("Misère");
  return getSuitSymbol(denomination);
}

function bidLabel(bid: Bid | null): Text {
  if (!bid) return "—";
  return phrase("{level} {denomination} by {bidder}", {
    level: bid.level,
    denomination: denominationLabel(bid.denomination),
    bidder: bid.bidder,
  });
}

function compareBids(mode: GameMode, a: Bid, b: Bid): number {
  if (a.level !== b.level) return a.level - b.level;
  const order = denominationOrder(mode);
  return order.indexOf(a.denomination) - order.indexOf(b.denomination);
}

function parseBidAction(
  action: string
): { level: number; denomination: Denomination } | null {
  const match = /^bid:(\d):(misere|spades|clubs|diamonds|hearts|grand)$/.exec(
    action
  );
  if (!match) return null;
  return {
    level: Number(match[1]),
    denomination: match[2] as Denomination,
  };
}

function bidActionId(level: number, denomination: Denomination): string {
  return `bid:${level}:${denomination}`;
}

function asSeat(playerId: string): Seat | null {
  return isSeat(playerId) ? playerId : null;
}

function handCardCount(state: ValidationState, seat: Seat): number {
  const pile = state.piles[`${seat}-hand`];
  if (!pile) return 0;
  if (Array.isArray(pile.cards)) return pile.cards.length;
  if (typeof pile.size === "number") return pile.size;
  return 0;
}

function nextSeatWithCards(
  state: ValidationState,
  dealNumber: number,
  fromSeat: Seat,
  blockedSeats: Set<Seat>
): Seat | null {
  let probe = nextSeat(dealNumber, fromSeat);
  for (let i = 0; i < SEATS.length; i++) {
    if (!blockedSeats.has(probe) && handCardCount(state, probe) > 0) {
      return probe;
    }
    probe = nextSeat(dealNumber, probe);
  }
  return null;
}

function getCardFromPile(
  state: ValidationState,
  pileId: string,
  cardId: number
): { id: number; rank: string; suit: string } | null {
  const pile = state.piles[pileId];
  if (!pile?.cards) return null;
  return pile.cards.find((card) => card.id === cardId) ?? null;
}

function isHigherRank(rankA: string, rankB: string): boolean {
  return (RANK_VALUE[rankA] ?? 0) > (RANK_VALUE[rankB] ?? 0);
}

function trumpSuit(contract: Contract | null): string | null {
  if (!contract || contract.allPass) return null;
  if (
    contract.denomination === "spades" ||
    contract.denomination === "clubs" ||
    contract.denomination === "diamonds" ||
    contract.denomination === "hearts"
  ) {
    return contract.denomination;
  }
  return null;
}

function determineTrickWinner(
  trickCards: TrickCard[],
  contract: Contract | null
): Seat {
  const first = trickCards[0];
  let winning = first;
  const leadSuit = first.suit;
  const trump = trumpSuit(contract);

  for (let i = 1; i < trickCards.length; i++) {
    const card = trickCards[i];
    const winningIsTrump = trump !== null && winning.suit === trump;
    const cardIsTrump = trump !== null && card.suit === trump;

    if (cardIsTrump && !winningIsTrump) {
      winning = card;
      continue;
    }
    if (winningIsTrump && !cardIsTrump) {
      continue;
    }

    if (card.suit === winning.suit) {
      if (isHigherRank(card.rank, winning.rank)) {
        winning = card;
      }
      continue;
    }

    if (
      !winningIsTrump &&
      card.suit === leadSuit &&
      winning.suit !== leadSuit
    ) {
      winning = card;
    }
  }

  return winning.player;
}

function getAllPassExchangeSteps(
  dealer: Seat,
  dealNumber: number
): Array<{ actor: Seat; target: Seat }> {
  // The dealer's left and the dealer's partner each pass a card across; the
  // dealer and the dealer's right pass one back.
  const order = [
    nextSeat(dealNumber, dealer),
    partnerOfForDeal(dealNumber, dealer),
    dealer,
    prevSeat(dealNumber, dealer),
  ];
  return order.map((actor) => ({
    actor,
    target: partnerOfForDeal(dealNumber, actor),
  }));
}

function formatDealMode(mode: GameMode | null): Text {
  if (mode === "kitty") return phrase("Kitty");
  if (mode === "kotka") return phrase("Kotka");
  return "—";
}

const PHASE_NAMES: Record<SkruuviPhase, Phrase> = {
  setup: phrase("Before the deal"),
  auction: phrase("Bidding"),
  "kitty-bidder-pass4": phrase("Passing 4 cards"),
  "kitty-partner-distribute3": phrase("Handing out 3 cards"),
  "kotka-pass4-out": phrase("Passing 4 cards"),
  "kotka-pass4-back": phrase("Passing 4 back"),
  "extended-bidding": phrase("More bidding"),
  "defender-exchange-out": phrase("Defenders swap"),
  "defender-exchange-back": phrase("Defenders swap"),
  "doubling-def-left": phrase("Doubling"),
  "doubling-def-right": phrase("Doubling"),
  "redouble-first": phrase("Redoubling"),
  "redouble-second": phrase("Redoubling"),
  "all-pass-exchange": phrase("Partners swap"),
  "all-pass-doubling": phrase("Doubling"),
  "all-pass-redouble-first": phrase("Redoubling"),
  "all-pass-redouble-second": phrase("Redoubling"),
  "ready-auction": phrase("Getting ready"),
  "ready-kitty": phrase("Getting ready"),
  "ready-contract": phrase("Getting ready"),
  play: phrase("Playing"),
};

function formatPhase(phase: SkruuviPhase): Text {
  return PHASE_NAMES[phase] ?? phase;
}

function sideLabelForSeat(rs: SkruuviRulesState, seat: Seat): Text {
  const partner = partnerOfForDeal(rs.dealNumber, seat);
  const [a, b] = [seat, partner].sort();
  return phrase("{a}, {b}", { a: seatRef(a), b: seatRef(b) });
}

function buildScoreboards(rs: SkruuviRulesState): Scoreboard[] {
  const scoreCells: ScoreboardCell[] = [
    { row: 0, col: 0, text: phrase("Player"), role: "header", align: "left" },
    { row: 0, col: 1, text: phrase("Side"), role: "header", align: "center" },
    { row: 0, col: 2, text: phrase("Total"), role: "header", align: "right" },
    {
      row: 0,
      col: 3,
      text: phrase("Last deal"),
      role: "header",
      align: "right",
    },
  ];

  SEATS.forEach((seat, idx) => {
    scoreCells.push(
      { row: idx + 1, col: 0, text: seatText(seat), align: "left" },
      {
        row: idx + 1,
        col: 1,
        text: sideLabelForSeat(rs, seat),
        align: "center",
      },
      {
        row: idx + 1,
        col: 2,
        text: String(rs.scores[seat] ?? 0),
        align: "right",
      },
      {
        row: idx + 1,
        col: 3,
        text: String(rs.lastDealDelta[seat] ?? 0),
        align: "right",
      }
    );
  });

  const detailsCells: ScoreboardCell[] = [
    { row: 0, col: 0, text: phrase("Field"), role: "header", align: "left" },
    { row: 0, col: 1, text: phrase("Value"), role: "header", align: "left" },
    { row: 1, col: 0, text: phrase("Deal"), role: "header", align: "left" },
    { row: 1, col: 1, text: `${rs.dealNumber}/${TOTAL_DEALS}` },
    { row: 2, col: 0, text: phrase("Mode"), role: "header", align: "left" },
    { row: 2, col: 1, text: formatDealMode(rs.mode) },
    { row: 3, col: 0, text: phrase("Phase"), role: "header", align: "left" },
    { row: 3, col: 1, text: formatPhase(rs.phase) },
    {
      row: 4,
      col: 0,
      text: phrase("Bid / Contract"),
      role: "header",
      align: "left",
    },
    {
      row: 4,
      col: 1,
      text: rs.contract?.allPass
        ? phrase("All-pass Misère")
        : bidLabel(rs.auction.highestBid),
    },
    { row: 5, col: 0, text: phrase("Tricks"), role: "header", align: "left" },
    {
      row: 5,
      col: 1,
      text: `NS ${rs.round.tricksNS} / EW ${rs.round.tricksEW}`,
    },
    {
      row: 6,
      col: 0,
      text: phrase("Multiplier"),
      role: "header",
      align: "left",
    },
    {
      row: 6,
      col: 1,
      text: rs.contract ? `x${rs.contract.multiplier}` : "x1",
    },
    { row: 7, col: 0, text: phrase("Dealer"), role: "header", align: "left" },
    { row: 7, col: 1, text: seatText(rs.dealer) },
  ];

  return [
    {
      id: "skruuvi-score",
      title: phrase("Scores"),
      rows: 5,
      cols: 4,
      cells: scoreCells,
    },
    {
      id: "skruuvi-round",
      title: phrase("This deal"),
      rows: 8,
      cols: 2,
      cells: detailsCells,
    },
  ];
}

function buildStartActions(currentPlayer: string | null): ActionGrid {
  if (!currentPlayer) return { rows: 0, cols: 0, cells: [] };
  return {
    rows: 1,
    cols: 1,
    cells: [
      {
        id: "start-game",
        label: phrase("Start deal"),
        enabled: true,
        row: 0,
        col: 0,
      },
    ],
  };
}

function buildBidActions(
  rs: SkruuviRulesState,
  currentPlayer: Seat,
  mode: GameMode,
  isExtended: boolean
): ActionGrid {
  const order = denominationOrder(mode);
  const minOpenLevel =
    !isExtended && rs.auction.highestBid === null && mode === "kotka" ? 6 : 1;
  const minFinal = contractMinLevel(mode);
  // A main player may pass below the minimum, as long as the pass does not
  // end the bidding there.
  const passEnabled =
    !isExtended ||
    (rs.auction.highestBid?.level ?? 0) >= minFinal ||
    rs.auction.consecutivePasses < 3;

  // Each column is named once, above it, so a button shows only its level
  // and suit and stays one short line.
  const cells: ActionCell[] = order.map((denomination, col) => ({
    id: `heading:${denomination}`,
    label:
      denomination === "misere"
        ? phrase("Misère")
        : denominationLabel(denomination),
    enabled: false,
    heading: true,
    row: 0,
    col,
  }));
  let row = 1;
  for (let level = 1; level <= 7; level++) {
    let col = 0;
    for (const denomination of order) {
      const candidate: Bid = { level, denomination, bidder: currentPlayer };
      const higherThanCurrent = rs.auction.highestBid
        ? compareBids(mode, candidate, rs.auction.highestBid) > 0
        : level >= minOpenLevel;
      cells.push({
        id: bidActionId(level, denomination),
        label:
          denomination === "misere" || denomination === "grand"
            ? `${level}`
            : `${level}${denominationLabel(denomination)}`,
        enabled: higherThanCurrent,
        row,
        col,
      });
      col++;
    }
    row++;
  }

  cells.push({
    id: "pass",
    label: phrase("Pass"),
    enabled: passEnabled,
    row,
    col: 0,
    colspan: Math.max(1, order.length),
  });

  return {
    rows: row + 1,
    cols: Math.max(1, order.length),
    cells,
    keypad: true,
  };
}

function buildDoubleActions(
  canDouble: boolean,
  canRedouble: boolean
): ActionGrid {
  const cells: ActionCell[] = [
    { id: "pass", label: phrase("Pass"), enabled: true, row: 0, col: 0 },
  ];
  if (canDouble) {
    cells.push({
      id: "double",
      label: phrase("Double"),
      enabled: true,
      row: 0,
      col: 1,
    });
  }
  if (canRedouble) {
    cells.push({
      id: "redouble",
      label: phrase("Redouble"),
      enabled: true,
      row: 0,
      col: canDouble ? 2 : 1,
    });
  }
  return { rows: 1, cols: Math.max(2, cells.length), cells };
}

function isReadyPhase(phase: SkruuviPhase): boolean {
  return (
    phase === "ready-auction" ||
    phase === "ready-kitty" ||
    phase === "ready-contract"
  );
}

function formatContractSummary(rs: SkruuviRulesState): Text | null {
  const contract = rs.contract;
  if (!contract) return null;
  if (contract.allPass) {
    if (contract.multiplier === 3) return phrase("All-pass Misère, redoubled.");
    if (contract.multiplier === 2) return phrase("All-pass Misère, doubled.");
    return phrase("All-pass Misère.");
  }
  const params = {
    player: contract.declarer ? seatRef(contract.declarer) : "",
    level: contract.level,
    denomination: denominationLabel(contract.denomination),
  };
  if (contract.multiplier === 3)
    return phrase("{player} plays {level} {denomination}, redoubled.", params);
  if (contract.multiplier === 2)
    return phrase("{player} plays {level} {denomination}, doubled.", params);
  return phrase("{player} plays {level} {denomination}.", params);
}

function skruuviActions(
  state: ValidationState,
  rs: SkruuviRulesState,
  currentPlayer: string | null
): ActionGrid {
  let actions: ActionGrid = { rows: 0, cols: 0, cells: [] };
  if (rs.phase === "setup" && !isOver(state)) {
    actions = buildStartActions(currentPlayer);
  } else if (isReadyPhase(rs.phase)) {
    actions =
      (rs.phase === "ready-contract" || rs.phase === "ready-auction") &&
      rs.mode &&
      currentPlayer &&
      isSeat(currentPlayer)
        ? readyInBar(buildBidActions(rs, currentPlayer, rs.mode, false))
        : readyGrid();
  } else if (
    (rs.phase === "auction" || rs.phase === "extended-bidding") &&
    rs.mode &&
    currentPlayer &&
    isSeat(currentPlayer)
  ) {
    actions = buildBidActions(
      rs,
      currentPlayer,
      rs.mode,
      rs.phase === "extended-bidding"
    );
  } else if (
    rs.phase === "doubling-def-left" ||
    rs.phase === "doubling-def-right" ||
    rs.phase === "all-pass-doubling"
  ) {
    actions = buildDoubleActions(true, false);
  } else if (
    rs.phase === "redouble-first" ||
    rs.phase === "redouble-second" ||
    rs.phase === "all-pass-redouble-first" ||
    rs.phase === "all-pass-redouble-second"
  ) {
    actions = buildDoubleActions(false, true);
  }

  return actions;
}

function withUiEvents(
  rs: SkruuviRulesState,
  events: EngineEvent[],
  currentPlayer: string | null
) {
  events.push({ type: "set-rules-state", rulesState: rs });
  events.push({ type: "set-current-player", player: currentPlayer });
}

function ensureSkruuviSeats(state: ValidationState): string | null {
  if (state.players.length !== 4) {
    return "Skruuvi is played by four players.";
  }
  const ids = state.players
    .map((p) => p.id)
    .sort()
    .join(",");
  if (ids !== "E,N,S,W") {
    return "Skruuvi requires seat ids N, E, S, W.";
  }
  return null;
}

function buildDealStart(
  state: ValidationState,
  rs: SkruuviRulesState
): ValidationResult {
  const seatError = ensureSkruuviSeats(state);
  if (seatError) {
    return { valid: false, reason: seatError, engineEvents: [] };
  }

  const nextDealNumber = rs.dealNumber + 1;
  const mode = modeForDeal(nextDealNumber);
  const cardsPerPlayer = mode === "kitty" ? 12 : 13;
  const dealer = rs.dealer;
  const startSeat = nextSeat(nextDealNumber, dealer);

  const seatChange = seatChangeText(nextDealNumber);
  const events: EngineEvent[] = [];
  // Announced first, so it shows while the cards go to the new places.
  if (seatChange) {
    events.push({
      type: "announce",
      text: seatChange,
      anchor: { type: "screen" },
    });
  }
  events.push(...gatherAllCards(state));

  const shuffled = shuffleAllCards(state, nextDealNumber, "SKRUUVI", {
    useCurrentDeckIfFull: false,
  });

  const targets: Seat[] = [];
  let s: Seat = startSeat;
  for (let i = 0; i < 4; i++) {
    targets.push(s);
    s = nextSeat(nextDealNumber, s);
  }

  const dealTargets = targets.map((seat) => `${seat}-hand`);
  const { events: dealEvents } = distributeRoundRobin(
    shuffled,
    dealTargets,
    cardsPerPlayer
  );
  events.push(...dealEvents);

  const nextRulesState: SkruuviRulesState = {
    ...rs,
    hasDealt: true,
    phase: "auction",
    dealNumber: nextDealNumber,
    mode,
    result: null,
    auction: {
      history: [],
      highestBid: null,
      consecutivePasses: 0,
      totalCalls: 0,
      mainFirstBidLevel: null,
    },
    mainPlayers: null,
    contract: null,
    round: buildEmptyRound(),
    exchange: {
      bidderPassedCount: 0,
      partnerGivenTo: [],
      kotkaOutCount: 0,
      kotkaBackCount: 0,
      allPassExchangeIndex: 0,
    },
    allPassDoublingPasses: 0,
    lastDealDelta: { N: 0, E: 0, S: 0, W: 0 },
    recap: [
      ...(seatChange ? [seatChange] : []),
      phrase("Deal {n} started ({mode}), dealer {dealer}.", {
        n: nextDealNumber,
        mode: formatDealMode(mode),
        dealer,
      }),
    ],
  };

  withUiEvents(nextRulesState, events, dealer);
  return { valid: true, engineEvents: events };
}

/** Stops for everyone to see the final contract before the first lead. */
function enterPlayPhase(
  state: ValidationState,
  rs: SkruuviRulesState,
  events: EngineEvent[],
  openingLeader: Seat
) {
  const gated: SkruuviRulesState = {
    ...rs,
    phase: "ready-contract",
    ready: emptyReady(SEATS),
    readyLeader: openingLeader,
  };
  withUiEvents(gated, events, openingLeader);
}

function startPlayPhase(
  state: ValidationState,
  rs: SkruuviRulesState,
  events: EngineEvent[],
  openingLeader: Seat
) {
  const nextRulesState: SkruuviRulesState = {
    ...rs,
    phase: "play",
    round: {
      ...rs.round,
      trickNumber: 1,
      currentTrick: [],
      tricksNS: 0,
      tricksEW: 0,
      acePenaltyNS: 0,
      acePenaltyEW: 0,
      allPassTrickPenaltyNS: 0,
      allPassTrickPenaltyEW: 0,
    },
  };
  delete nextRulesState.ready;
  delete nextRulesState.readyLeader;

  withUiEvents(nextRulesState, events, openingLeader);
}

function computeContractComponent(
  contract: Contract,
  mainTricks: number
): number {
  if (contract.allPass) return 0;

  const level = contract.level;
  const multiplier = contract.multiplier;
  const madeTrumpGrand = level === 5 ? 25 : level === 6 ? 35 : 50;
  const madeMisere = level === 5 ? 10 : level === 6 ? 20 : 35;
  const overtrickValue = level < 7 ? 2 : 0;
  const firstUnderTrumpGrand = level === 5 ? 5 : level === 6 ? 10 : 15;
  const firstUnderMisere = level === 5 ? 10 : level === 6 ? 15 : 20;

  if (contract.denomination === "misere") {
    const maxAllowed = 7 - level;
    if (mainTricks <= maxAllowed) {
      const overtricks = maxAllowed - mainTricks;
      return (madeMisere + overtricks * overtrickValue) * multiplier;
    }
    const under = mainTricks - maxAllowed;
    const penalty = firstUnderMisere + Math.max(0, under - 1) * 5;
    return -penalty * multiplier;
  }

  const target = 6 + level;
  if (mainTricks >= target) {
    const overtricks = mainTricks - target;
    return (madeTrumpGrand + overtricks * overtrickValue) * multiplier;
  }
  const under = target - mainTricks;
  const penalty = firstUnderTrumpGrand + Math.max(0, under - 1) * 5;
  return -penalty * multiplier;
}

function computeSeatDeltas(rs: SkruuviRulesState): {
  deltas: Record<Seat, number>;
  summary: Text;
} {
  const contract = rs.contract;
  if (!contract) {
    return {
      deltas: { N: 0, E: 0, S: 0, W: 0 },
      summary: phrase("No contract."),
    };
  }

  const zero: Record<Seat, number> = { N: 0, E: 0, S: 0, W: 0 };

  if (contract.allPass) {
    const nsPenalty =
      rs.round.allPassTrickPenaltyNS * contract.multiplier +
      rs.round.acePenaltyNS;
    const ewPenalty =
      rs.round.allPassTrickPenaltyEW * contract.multiplier +
      rs.round.acePenaltyEW;
    const ns = ewPenalty - nsPenalty;
    const ew = -ns;
    const result: Record<Seat, number> = { ...zero };
    for (const seat of seatsForSide(rs.dealNumber, "NS")) {
      result[seat] = ns;
    }
    for (const seat of seatsForSide(rs.dealNumber, "EW")) {
      result[seat] = ew;
    }
    return {
      deltas: result,
      summary: phrase("All-pass Misère: NS penalty {ns}, EW penalty {ew}.", {
        ns: nsPenalty,
        ew: ewPenalty,
      }),
    };
  }

  const declarerSide = contract.side!;
  const defendersSide: Partnership = declarerSide === "NS" ? "EW" : "NS";
  const mainTricks =
    declarerSide === "NS" ? rs.round.tricksNS : rs.round.tricksEW;
  const component = computeContractComponent(contract, mainTricks);

  const sideAcePenalty =
    declarerSide === "NS" ? rs.round.acePenaltyNS : rs.round.acePenaltyEW;
  const oppAcePenalty =
    defendersSide === "NS" ? rs.round.acePenaltyNS : rs.round.acePenaltyEW;
  const declarerDelta = component + (oppAcePenalty - sideAcePenalty);
  const defendersDelta = -declarerDelta;

  const result: Record<Seat, number> = { ...zero };
  for (const seat of seatsForSide(rs.dealNumber, declarerSide)) {
    result[seat] = declarerDelta;
  }
  for (const seat of seatsForSide(rs.dealNumber, defendersSide)) {
    result[seat] = defendersDelta;
  }

  return {
    deltas: result,
    summary:
      mainTricks === 1
        ? phrase(
            "{level} {denomination} x{multiplier} by {player}: the main side won {n} trick.",
            {
              level: contract.level,
              denomination: denominationLabel(contract.denomination),
              multiplier: contract.multiplier,
              player: contract.declarer ?? "",
              n: mainTricks,
            }
          )
        : phrase(
            "{level} {denomination} x{multiplier} by {player}: the main side won {n} tricks.",
            {
              level: contract.level,
              denomination: denominationLabel(contract.denomination),
              multiplier: contract.multiplier,
              player: contract.declarer ?? "",
              n: mainTricks,
            }
          ),
  };
}

function determineWinner(scores: Record<Seat, number>): Seat | null {
  const ranked = [...SEATS].sort((a, b) => (scores[b] ?? 0) - (scores[a] ?? 0));
  if ((scores[ranked[0]] ?? 0) === (scores[ranked[1]] ?? 0)) {
    return null;
  }
  return ranked[0];
}

function finishRound(
  state: ValidationState,
  rs: SkruuviRulesState,
  events: EngineEvent[]
) {
  const { deltas, summary } = computeSeatDeltas(rs);
  const sideNs = seatsForSide(rs.dealNumber, "NS");
  const sideEw = seatsForSide(rs.dealNumber, "EW");
  const nsValue = sideNs.length > 0 ? (deltas[sideNs[0]] ?? 0) : 0;
  const ewValue = sideEw.length > 0 ? (deltas[sideEw[0]] ?? 0) : 0;

  const nextScores: Record<Seat, number> = {
    N: (rs.scores.N ?? 0) + (deltas.N ?? 0),
    E: (rs.scores.E ?? 0) + (deltas.E ?? 0),
    S: (rs.scores.S ?? 0) + (deltas.S ?? 0),
    W: (rs.scores.W ?? 0) + (deltas.W ?? 0),
  };
  const lastDealDelta: Record<Seat, number> = { ...deltas };
  const resultText: Text = phrase("Deal {n} scored: NS {ns}, EW {ew}.", {
    n: rs.dealNumber,
    ns: nsValue >= 0 ? `+${nsValue}` : String(nsValue),
    ew: ewValue >= 0 ? `+${ewValue}` : String(ewValue),
  });
  // rulesState keeps `resultText` and `summary` as saved games recorded them;
  // what is announced names each seat with seatRef.

  const roundSummary = phrase("{summary} {result}", {
    summary,
    result: resultText,
  });
  const finishedGame = rs.dealNumber >= TOTAL_DEALS;
  if (finishedGame) {
    const winner = determineWinner(nextScores);
    const endState: SkruuviRulesState = {
      ...rs,
      hasDealt: false,
      phase: "setup",
      scores: nextScores,
      lastDealDelta,
      result: resultText,
      recap: [...rs.recap.slice(-4), roundSummary],
    };
    withUiEvents(endState, events, null);
    if (winner) {
      events.push({ type: "set-winner", winner });
    } else {
      events.push({
        type: "announce",
        text: phrase("The match is over: it's a tie."),
        anchor: { type: "screen" },
      });
      events.push({ type: "set-winner", winner: null });
    }
    return;
  }

  const nextDealer = nextSeat(rs.dealNumber + 1, rs.dealer);
  const nextState: SkruuviRulesState = {
    ...rs,
    hasDealt: false,
    phase: "setup",
    dealer: nextDealer,
    scores: nextScores,
    lastDealDelta,
    result: resultText,
    mode: null,
    auction: {
      history: [],
      highestBid: null,
      consecutivePasses: 0,
      totalCalls: 0,
      mainFirstBidLevel: null,
    },
    mainPlayers: null,
    contract: null,
    round: buildEmptyRound(),
    exchange: {
      bidderPassedCount: 0,
      partnerGivenTo: [],
      kotkaOutCount: 0,
      kotkaBackCount: 0,
      allPassExchangeIndex: 0,
    },
    allPassDoublingPasses: 0,
    recap: [...rs.recap.slice(-4), roundSummary],
  };

  withUiEvents(nextState, events, nextDealer);
}

function applyRoundTrickProgress(
  rs: SkruuviRulesState,
  trickCards: TrickCard[],
  winner: Seat
): SkruuviRulesState {
  const round = { ...rs.round };
  const winnerSide = sideOfForDeal(rs.dealNumber, winner);
  const aceCount = trickCards.filter((card) => card.rank === "A").length;

  if (winnerSide === "NS") {
    round.tricksNS += 1;
    if (rs.contract?.allPass) {
      round.allPassTrickPenaltyNS += 1;
    }
    if (rs.contract?.allPass || rs.contract?.denomination === "misere") {
      round.acePenaltyNS += aceCount * round.trickNumber;
    }
  } else {
    round.tricksEW += 1;
    if (rs.contract?.allPass) {
      round.allPassTrickPenaltyEW += 1;
    }
    if (rs.contract?.allPass || rs.contract?.denomination === "misere") {
      round.acePenaltyEW += aceCount * round.trickNumber;
    }
  }

  round.currentTrick = [];
  round.trickNumber += 1;

  return { ...rs, round };
}

function legalMoveTargetsForCurrentPhase(
  rs: SkruuviRulesState,
  player: Seat
): string[] {
  if (rs.phase === "play") {
    return ["table"];
  }
  if (!rs.mainPlayers && rs.phase !== "all-pass-exchange") {
    return [];
  }
  if (rs.phase === "kitty-bidder-pass4") {
    return [`${rs.mainPlayers!.partner}-hand`];
  }
  if (rs.phase === "kitty-partner-distribute3") {
    const disallowed = new Set<Seat>([
      rs.mainPlayers!.partner,
      ...rs.exchange.partnerGivenTo,
    ]);
    return SEATS.filter((seat) => !disallowed.has(seat)).map(
      (seat) => `${seat}-hand`
    );
  }
  if (rs.phase === "kotka-pass4-out") {
    return [`${rs.mainPlayers!.partner}-hand`];
  }
  if (rs.phase === "kotka-pass4-back") {
    return [`${rs.mainPlayers!.bidder}-hand`];
  }
  if (rs.phase === "defender-exchange-out") {
    return [`${partnerOfForDeal(rs.dealNumber, player)}-hand`];
  }
  if (rs.phase === "defender-exchange-back") {
    return [`${partnerOfForDeal(rs.dealNumber, player)}-hand`];
  }
  if (rs.phase === "all-pass-exchange") {
    const step = getAllPassExchangeSteps(rs.dealer, rs.dealNumber)[
      rs.exchange.allPassExchangeIndex
    ];
    if (!step) return [];
    return [`${step.target}-hand`];
  }
  return [];
}

/** Says where a card may go now, for a card put somewhere else. */
function whereCardsGo(targets: string[]): Text {
  if (targets.length === 0) {
    return phrase(
      "Cards are played after the bidding. Choose from the options first."
    );
  }
  if (targets.includes("table")) return phrase("Play your card to the table.");
  const [first, second, third] = targets
    .map((pileId) => asSeat(pileId.replace(/-hand$/, "")))
    .filter((seat): seat is Seat => !!seat)
    .map(seatRef);
  if (third)
    return phrase("Give this card to {first}, {second} or {third}.", {
      first,
      second,
      third,
    });
  if (second)
    return phrase("Give this card to {first} or {second}.", { first, second });
  return phrase("Give this card to {player}.", { player: first ?? "" });
}

function validateActionAvailable(
  state: ValidationState,
  rs: SkruuviRulesState,
  action: string
): Text | null {
  const currentPlayer = asSeat(state.currentPlayer ?? "");
  if (!currentPlayer) return phrase("Nobody is to play just now.");
  let actions: ActionGrid = { rows: 0, cols: 0, cells: [] };

  if (rs.phase === "auction" || rs.phase === "extended-bidding") {
    if (!rs.mode) return phrase("The kind of deal isn't settled yet.");
    actions = buildBidActions(
      rs,
      currentPlayer,
      rs.mode,
      rs.phase === "extended-bidding"
    );
  } else if (
    rs.phase === "doubling-def-left" ||
    rs.phase === "doubling-def-right" ||
    rs.phase === "all-pass-doubling"
  ) {
    actions = buildDoubleActions(true, false);
  } else if (
    rs.phase === "redouble-first" ||
    rs.phase === "redouble-second" ||
    rs.phase === "all-pass-redouble-first" ||
    rs.phase === "all-pass-redouble-second"
  ) {
    actions = buildDoubleActions(false, true);
  } else if (rs.phase === "setup") {
    actions = buildStartActions(currentPlayer);
  } else if (isReadyPhase(rs.phase)) {
    actions = readyGrid();
  } else {
    return phrase(
      "There is nothing to choose just now. Play a card from your hand."
    );
  }

  const cell = actions.cells.find((entry) => entry.id === action);
  if (!cell) return phrase("That choice isn't open to you now.");
  if (!cell.enabled) {
    return action.startsWith("bid:") && rs.auction.highestBid
      ? phrase("Your bid must be higher than the last one.")
      : phrase("That choice isn't open to you now.");
  }
  return null;
}

function handleReady(
  state: ValidationState,
  intent: ClientIntent,
  rs: SkruuviRulesState,
  actor: Seat
): ValidationResult {
  if (intent.type !== "action" || intent.action !== READY_ACTION) {
    return {
      valid: false,
      reason: phrase("Look over the table, then press Ready."),
      engineEvents: [],
    };
  }
  const press = pressReady({
    order: SEATS,
    ready: rs.ready,
    seat: actor,
    turn: state.currentPlayer,
    strictTurn: false,
    notYourTurn: phrase("It's not your turn yet."),
    alreadyReady: phrase("You are already ready."),
  });
  if (!press.ok) {
    return { valid: false, reason: press.reason, engineEvents: [] };
  }
  const events: EngineEvent[] = [];

  if (press.waitingFor) {
    withUiEvents({ ...rs, ready: press.ready }, events, press.waitingFor);
    return { valid: true, engineEvents: events };
  }

  const rest = { ...rs };
  delete rest.ready;
  delete rest.readyLeader;
  if (rs.phase === "ready-auction") {
    const auctionBidder = rs.mainPlayers!.bidder;
    if (rs.mode === "kitty") {
      const kittyCards = (state.piles.deck.cards ?? []).map((card) => card.id);
      if (kittyCards.length !== 4) {
        return {
          valid: false,
          reason: phrase("The kitty should hold 4 cards."),
          engineEvents: [],
        };
      }
      events.push({
        type: "move-cards",
        fromPileId: "deck",
        toPileId: "table",
        cardIds: kittyCards as [number, ...number[]],
      });
      events.push({
        type: "announce",
        text: phrase("The kitty is turned face up."),
        anchor: { type: "pile", pileId: "table" },
      });
      withUiEvents(
        { ...rest, phase: "ready-kitty", ready: emptyReady(SEATS) },
        events,
        auctionBidder
      );
      return { valid: true, engineEvents: events };
    }
    withUiEvents({ ...rest, phase: "kotka-pass4-out" }, events, auctionBidder);
    return { valid: true, engineEvents: events };
  }
  if (rs.phase === "ready-contract") {
    startPlayPhase(
      state,
      rs,
      events,
      rs.readyLeader ?? nextSeat(rs.dealNumber, rs.dealer)
    );
    return { valid: true, engineEvents: events };
  }
  const bidder = rs.mainPlayers!.bidder;
  const kittyCards = (state.piles.table.cards ?? []).map((card) => card.id);
  if (kittyCards.length > 0) {
    events.push({
      type: "move-cards",
      fromPileId: "table",
      toPileId: `${bidder}-hand`,
      cardIds: kittyCards as [number, ...number[]],
    });
  }
  withUiEvents({ ...rest, phase: "kitty-bidder-pass4" }, events, bidder);
  return { valid: true, engineEvents: events };
}

const validate: GameRuleModule["validate"] = (
  state: ValidationState,
  intent: ClientIntent
): ValidationResult => {
  const rs = getRulesState(state.rulesState);
  const currentPlayer = asSeat(state.currentPlayer ?? "");

  if (isOver(state)) {
    return {
      valid: false,
      reason: phrase("This match is over. Start a new one from the menu."),
      engineEvents: [],
    };
  }

  if (!isSeat(intent.playerId)) {
    return {
      valid: false,
      reason: phrase("Skruuvi is played by North, East, South and West."),
      engineEvents: [],
    };
  }
  const actor = intent.playerId as Seat;

  if (rs.phase === "setup" && !rs.hasDealt) {
    if (intent.type !== "action") {
      return {
        valid: false,
        reason: phrase("Deal the cards to begin."),
        engineEvents: [],
      };
    }
    if (currentPlayer && actor !== currentPlayer) {
      return {
        valid: false,
        reason: phrase("The dealer deals the cards."),
        engineEvents: [],
      };
    }
    if (intent.action === "start-game") {
      return buildDealStart(state, rs);
    }
    return {
      valid: false,
      reason: phrase("Deal the cards to begin."),
      engineEvents: [],
    };
  }

  if (!currentPlayer || actor !== currentPlayer) {
    return {
      valid: false,
      reason: phrase("It's not your turn yet."),
      engineEvents: [],
    };
  }

  if (isReadyPhase(rs.phase)) {
    return handleReady(state, intent, rs, actor);
  }

  const events: EngineEvent[] = [];

  if (rs.phase === "play" && intent.type === "action") {
    if (intent.action !== "continue-play") {
      return {
        valid: false,
        reason: phrase("Now play a card from your hand."),
        engineEvents: [],
      };
    }
    if (handCardCount(state, actor) > 0) {
      return {
        valid: false,
        reason: phrase("Play your cards first."),
        engineEvents: [],
      };
    }

    const trickPlayers = new Set<Seat>(
      rs.round.currentTrick.map((entry) => entry.player)
    );
    const nextWithCards = nextSeatWithCards(
      state,
      rs.dealNumber,
      actor,
      trickPlayers
    );

    if (nextWithCards) {
      withUiEvents(rs, events, nextWithCards);
      return { valid: true, engineEvents: events };
    }

    if (rs.round.currentTrick.length === 0) {
      finishRound(state, rs, events);
      return { valid: true, engineEvents: events };
    }

    const winner = determineTrickWinner(rs.round.currentTrick, rs.contract);
    let afterTrick = applyRoundTrickProgress(rs, rs.round.currentTrick, winner);
    const tableCardIds = (state.piles.table.cards ?? []).map((c) => c.id);
    if (tableCardIds.length > 0) {
      events.push({
        type: "move-cards",
        fromPileId: "table",
        toPileId: "deck",
        cardIds: tableCardIds as [number, ...number[]],
      });
    }
    events.push(clearTrickCaption(state, "table"));
    events.push({
      type: "announce",
      text: phrase("{player} takes trick {n}.", {
        player: seatRef(winner),
        n: rs.round.trickNumber,
      }),
      anchor: { type: "pile", pileId: "table" },
    });

    const allHandsEmpty = SEATS.every(
      (seat) => handCardCount(state, seat) === 0
    );
    if (allHandsEmpty || afterTrick.round.trickNumber > 13) {
      finishRound(state, afterTrick, events);
      return { valid: true, engineEvents: events };
    }

    afterTrick = { ...afterTrick, round: { ...afterTrick.round } };
    withUiEvents(afterTrick, events, winner);
    return { valid: true, engineEvents: events };
  }

  if (intent.type === "action") {
    const availabilityError = validateActionAvailable(state, rs, intent.action);
    if (availabilityError) {
      return { valid: false, reason: availabilityError, engineEvents: [] };
    }

    if (rs.phase === "auction") {
      if (!rs.mode) {
        return {
          valid: false,
          reason: phrase("The kind of deal isn't settled yet."),
          engineEvents: [],
        };
      }
      const nextRulesState: SkruuviRulesState = {
        ...rs,
        auction: { ...rs.auction },
      };

      nextRulesState.auction.totalCalls += 1;

      if (intent.action === "pass") {
        nextRulesState.auction.history = [
          ...nextRulesState.auction.history,
          { player: actor, call: "pass" },
        ];
        nextRulesState.auction.consecutivePasses += 1;

        const allPassFirstRound =
          nextRulesState.auction.highestBid === null &&
          nextRulesState.auction.totalCalls === 4 &&
          nextRulesState.auction.consecutivePasses === 4;

        if (allPassFirstRound) {
          const mode = nextRulesState.mode!;
          const contract: Contract = {
            level: 0,
            denomination: "misere",
            declarer: null,
            side: null,
            multiplier: 1,
            doubledBy: null,
            redoubledBy: null,
            allPass: true,
          };
          const afterAllPass: SkruuviRulesState = {
            ...nextRulesState,
            contract,
            phase: "all-pass-exchange",
            exchange: { ...nextRulesState.exchange, allPassExchangeIndex: 0 },
            allPassDoublingPasses: 0,
            recap: [
              ...nextRulesState.recap,
              phrase("Everyone passed: All-pass Misère."),
            ],
          };

          if (mode === "kitty") {
            const kittyCards =
              state.piles.deck.cards?.map((card) => card.id) ?? [];
            if (kittyCards.length !== 4) {
              return {
                valid: false,
                reason: phrase("The kitty should hold 4 cards in this deal."),
                engineEvents: [],
              };
            }
            const order: Seat[] = [];
            let seat = nextSeat(afterAllPass.dealNumber, afterAllPass.dealer);
            for (let i = 0; i < 4; i++) {
              order.push(seat);
              seat = nextSeat(afterAllPass.dealNumber, seat);
            }
            for (let i = 0; i < 4; i++) {
              events.push({
                type: "move-cards",
                fromPileId: "deck",
                toPileId: `${order[i]}-hand`,
                cardIds: [kittyCards[i]],
              });
            }
          }

          const step = getAllPassExchangeSteps(
            afterAllPass.dealer,
            afterAllPass.dealNumber
          )[0];
          withUiEvents(afterAllPass, events, step.actor);
          return { valid: true, engineEvents: events };
        }

        if (
          nextRulesState.auction.highestBid &&
          nextRulesState.auction.consecutivePasses >= 8
        ) {
          const highest = nextRulesState.auction.highestBid;
          const bidder = highest.bidder;
          const partner = partnerOfForDeal(nextRulesState.dealNumber, bidder);

          const mainFirstBid = nextRulesState.auction.history.find(
            (entry) =>
              (entry.player === bidder || entry.player === partner) &&
              entry.call !== "pass"
          );
          const afterAuction: SkruuviRulesState = {
            ...nextRulesState,
            auction: {
              ...nextRulesState.auction,
              mainFirstBidLevel: mainFirstBid
                ? Number(mainFirstBid.call.split("-")[0])
                : highest.level,
            },
            mainPlayers: { bidder, partner },
            contract: {
              level: highest.level,
              denomination: highest.denomination,
              declarer: bidder,
              side: sideOfForDeal(nextRulesState.dealNumber, bidder),
              multiplier: 1,
              doubledBy: null,
              redoubledBy: null,
              allPass: false,
            },
            exchange: {
              ...nextRulesState.exchange,
              bidderPassedCount: 0,
              partnerGivenTo: [],
              kotkaOutCount: 0,
              kotkaBackCount: 0,
            },
          };

          const gatedAuction: SkruuviRulesState = {
            ...afterAuction,
            phase: "ready-auction",
            ready: emptyReady(SEATS),
          };
          withUiEvents(gatedAuction, events, bidder);
          return { valid: true, engineEvents: events };
        }

        const nextPlayer = nextSeat(rs.dealNumber, actor);
        withUiEvents(nextRulesState, events, nextPlayer);
        return { valid: true, engineEvents: events };
      }

      const parsed = parseBidAction(intent.action);
      if (!parsed) {
        return {
          valid: false,
          reason: phrase("That bid isn't one of the choices."),
          engineEvents: [],
        };
      }
      const bid: Bid = { ...parsed, bidder: actor };
      if (
        nextRulesState.auction.highestBid &&
        compareBids(rs.mode, bid, nextRulesState.auction.highestBid) <= 0
      ) {
        return {
          valid: false,
          reason: phrase("Your bid must be higher than the last one."),
          engineEvents: [],
        };
      }
      if (
        nextRulesState.auction.highestBid === null &&
        rs.mode === "kotka" &&
        bid.level < 6
      ) {
        return {
          valid: false,
          reason: phrase(
            "In Kotka the first bid must be at level 6 or higher."
          ),
          engineEvents: [],
        };
      }

      nextRulesState.auction.history = [
        ...nextRulesState.auction.history,
        { player: actor, call: `${bid.level}-${bid.denomination}` },
      ];
      nextRulesState.auction.highestBid = bid;
      nextRulesState.auction.consecutivePasses = 0;

      const nextPlayer = nextSeat(rs.dealNumber, actor);
      withUiEvents(nextRulesState, events, nextPlayer);
      return { valid: true, engineEvents: events };
    }

    if (rs.phase === "extended-bidding") {
      if (!rs.mode || !rs.mainPlayers || !rs.auction.highestBid) {
        return {
          valid: false,
          reason: phrase("The bidding can't go on from here."),
          engineEvents: [],
        };
      }

      const otherMain =
        actor === rs.mainPlayers.bidder
          ? rs.mainPlayers.partner
          : rs.mainPlayers.bidder;
      const nextRulesState: SkruuviRulesState = {
        ...rs,
        auction: { ...rs.auction },
      };

      if (intent.action === "pass") {
        nextRulesState.auction.history = [
          ...nextRulesState.auction.history,
          { player: actor, call: "pass" },
        ];
        nextRulesState.auction.consecutivePasses += 1;

        if (nextRulesState.auction.consecutivePasses >= 4) {
          const finalBid = nextRulesState.auction.highestBid;
          if (!finalBid) {
            return {
              valid: false,
              reason: phrase("Nobody has bid yet."),
              engineEvents: [],
            };
          }
          const minLevel = contractMinLevel(rs.mode);
          if (finalBid.level < minLevel) {
            return {
              valid: false,
              reason: phrase(
                "The final contract must be at level {level} or higher.",
                { level: minLevel }
              ),
              engineEvents: [],
            };
          }
          const declarer = finalBid.bidder;
          const nextContract: Contract = {
            level: finalBid.level,
            denomination: finalBid.denomination,
            declarer,
            side: sideOfForDeal(nextRulesState.dealNumber, declarer),
            multiplier: 1,
            doubledBy: null,
            redoubledBy: null,
            allPass: false,
          };
          const afterBidding: SkruuviRulesState = {
            ...nextRulesState,
            contract: nextContract,
            recap: [
              ...nextRulesState.recap,
              phrase("Contract: {bid}.", { bid: bidLabel(finalBid) }),
            ],
          };

          const defenderExchangeAllowed =
            afterBidding.mode === "kitty" &&
            (afterBidding.auction.mainFirstBidLevel ?? 7) < 6;

          if (defenderExchangeAllowed) {
            const [leftDef] = defendersClockwiseFrom(
              nextRulesState.dealNumber,
              declarer
            );
            const afterExchange = {
              ...afterBidding,
              phase: "defender-exchange-out" as SkruuviPhase,
            };
            withUiEvents(afterExchange, events, leftDef);
            return { valid: true, engineEvents: events };
          }

          const [firstDefender] = defendersClockwiseFrom(
            nextRulesState.dealNumber,
            declarer
          );
          const afterDoubles = {
            ...afterBidding,
            phase: "doubling-def-left" as SkruuviPhase,
          };
          withUiEvents(afterDoubles, events, firstDefender);
          return { valid: true, engineEvents: events };
        }

        withUiEvents(nextRulesState, events, otherMain);
        return { valid: true, engineEvents: events };
      }

      const parsed = parseBidAction(intent.action);
      if (!parsed) {
        return {
          valid: false,
          reason: phrase("That bid isn't one of the choices."),
          engineEvents: [],
        };
      }
      const bid: Bid = { ...parsed, bidder: actor };
      if (compareBids(rs.mode, bid, rs.auction.highestBid) <= 0) {
        return {
          valid: false,
          reason: phrase("Your bid must be higher than the last one."),
          engineEvents: [],
        };
      }

      nextRulesState.auction.history = [
        ...nextRulesState.auction.history,
        { player: actor, call: `${bid.level}-${bid.denomination}` },
      ];
      nextRulesState.auction.highestBid = bid;
      nextRulesState.auction.consecutivePasses = 0;

      withUiEvents(nextRulesState, events, otherMain);
      return { valid: true, engineEvents: events };
    }

    if (rs.phase === "doubling-def-left" || rs.phase === "doubling-def-right") {
      if (
        !rs.contract ||
        rs.contract.allPass ||
        rs.contract.declarer === null
      ) {
        return {
          valid: false,
          reason: phrase("Nobody has a contract yet."),
          engineEvents: [],
        };
      }
      const declarer = rs.contract.declarer;
      // The main pair is the declarer and their partner; after extended
      // bidding the declarer may be the original bidder's partner.
      const partner = partnerOfForDeal(rs.dealNumber, declarer);
      const bidder = declarer;
      const [firstDefender, secondDefender] = defendersClockwiseFrom(
        rs.dealNumber,
        declarer
      );

      if (intent.action === "double") {
        const doubled: SkruuviRulesState = {
          ...rs,
          phase: "redouble-first",
          contract: {
            ...rs.contract,
            multiplier: 2,
            doubledBy: actor,
          },
        };
        const redoubler1 = nextMainClockwiseFrom(
          rs.dealNumber,
          actor,
          bidder,
          partner
        );
        if (!redoubler1) {
          return {
            valid: false,
            reason: phrase("Nobody has a contract to redouble."),
            engineEvents: [],
          };
        }
        events.push({
          type: "announce",
          text: phrase("{player} doubles.", { player: seatRef(actor) }),
          anchor: { type: "screen" },
        });
        withUiEvents(doubled, events, redoubler1);
        return { valid: true, engineEvents: events };
      }

      if (intent.action !== "pass") {
        return {
          valid: false,
          reason: phrase("Choose Pass or Double."),
          engineEvents: [],
        };
      }

      if (rs.phase === "doubling-def-left") {
        const nextState = {
          ...rs,
          phase: "doubling-def-right" as SkruuviPhase,
        };
        withUiEvents(nextState, events, secondDefender);
        return { valid: true, engineEvents: events };
      }

      enterPlayPhase(state, rs, events, firstDefender);
      return { valid: true, engineEvents: events };
    }

    if (rs.phase === "redouble-first" || rs.phase === "redouble-second") {
      if (
        !rs.contract ||
        rs.contract.declarer === null ||
        !rs.contract.doubledBy
      ) {
        return {
          valid: false,
          reason: phrase(
            "Nobody has doubled, so there is nothing to redouble."
          ),
          engineEvents: [],
        };
      }
      const declarer = rs.contract.declarer;
      // The main pair is the declarer and their partner; after extended
      // bidding the declarer may be the original bidder's partner.
      const partner = partnerOfForDeal(rs.dealNumber, declarer);
      const bidder = declarer;
      const [openingLeader] = defendersClockwiseFrom(rs.dealNumber, declarer);
      if (intent.action === "redouble") {
        const redoubled: SkruuviRulesState = {
          ...rs,
          contract: {
            ...rs.contract,
            multiplier: 3,
            redoubledBy: actor,
          },
        };
        events.push({
          type: "announce",
          text: phrase("{player} redoubles.", { player: seatRef(actor) }),
          anchor: { type: "screen" },
        });
        enterPlayPhase(state, redoubled, events, openingLeader);
        return { valid: true, engineEvents: events };
      }

      if (intent.action !== "pass") {
        return {
          valid: false,
          reason: phrase("Choose Pass or Redouble."),
          engineEvents: [],
        };
      }

      if (rs.phase === "redouble-first") {
        const nextRedoubler = nextMainClockwiseFrom(
          rs.dealNumber,
          actor,
          bidder,
          partner
        );
        if (!nextRedoubler) {
          return {
            valid: false,
            reason: phrase("Nobody has a contract yet."),
            engineEvents: [],
          };
        }
        const nextState = { ...rs, phase: "redouble-second" as SkruuviPhase };
        withUiEvents(nextState, events, nextRedoubler);
        return { valid: true, engineEvents: events };
      }

      enterPlayPhase(state, rs, events, openingLeader);
      return { valid: true, engineEvents: events };
    }

    if (rs.phase === "all-pass-doubling") {
      if (!rs.contract || !rs.contract.allPass) {
        return {
          valid: false,
          reason: phrase("That choice is only for a deal everyone passed."),
          engineEvents: [],
        };
      }
      if (intent.action === "double") {
        const doubled: SkruuviRulesState = {
          ...rs,
          phase: "all-pass-redouble-first",
          contract: {
            ...rs.contract,
            multiplier: 2,
            doubledBy: actor,
          },
          allPassDoublingPasses: 0,
        };
        events.push({
          type: "announce",
          text: phrase("{player} doubles the All-pass Misère.", {
            player: seatRef(actor),
          }),
          anchor: { type: "screen" },
        });
        withUiEvents(doubled, events, nextSeat(rs.dealNumber, actor));
        return { valid: true, engineEvents: events };
      }

      if (intent.action !== "pass") {
        return {
          valid: false,
          reason: phrase("Choose Pass or Double."),
          engineEvents: [],
        };
      }
      const nextPasses = rs.allPassDoublingPasses + 1;
      if (nextPasses >= 4) {
        enterPlayPhase(state, rs, events, nextSeat(rs.dealNumber, rs.dealer));
        return { valid: true, engineEvents: events };
      }
      const nextState: SkruuviRulesState = {
        ...rs,
        allPassDoublingPasses: nextPasses,
      };
      withUiEvents(nextState, events, nextSeat(rs.dealNumber, actor));
      return { valid: true, engineEvents: events };
    }

    if (
      rs.phase === "all-pass-redouble-first" ||
      rs.phase === "all-pass-redouble-second"
    ) {
      if (!rs.contract || !rs.contract.allPass || !rs.contract.doubledBy) {
        return {
          valid: false,
          reason: phrase(
            "Nobody has doubled, so there is nothing to redouble."
          ),
          engineEvents: [],
        };
      }
      if (intent.action === "redouble") {
        const redoubled: SkruuviRulesState = {
          ...rs,
          contract: {
            ...rs.contract,
            multiplier: 3,
            redoubledBy: actor,
          },
        };
        events.push({
          type: "announce",
          text: phrase("{player} redoubles the All-pass Misère.", {
            player: seatRef(actor),
          }),
          anchor: { type: "screen" },
        });
        enterPlayPhase(
          state,
          redoubled,
          events,
          nextSeat(rs.dealNumber, rs.dealer)
        );
        return { valid: true, engineEvents: events };
      }

      if (intent.action !== "pass") {
        return {
          valid: false,
          reason: phrase("Choose Pass or Redouble."),
          engineEvents: [],
        };
      }

      if (rs.phase === "all-pass-redouble-first") {
        const nextState = {
          ...rs,
          phase: "all-pass-redouble-second" as SkruuviPhase,
        };
        withUiEvents(
          nextState,
          events,
          prevSeat(rs.dealNumber, rs.contract.doubledBy)
        );
        return { valid: true, engineEvents: events };
      }

      enterPlayPhase(state, rs, events, nextSeat(rs.dealNumber, rs.dealer));
      return { valid: true, engineEvents: events };
    }

    return {
      valid: false,
      reason: phrase("Now play a card from your hand."),
      engineEvents: [],
    };
  }

  if (intent.type !== "move") {
    return {
      valid: false,
      reason: phrase("Choose from the options or play a card."),
      engineEvents: [],
    };
  }

  const fromExpected = `${actor}-hand`;
  if (intent.fromPileId !== fromExpected) {
    return {
      valid: false,
      reason: phrase("Play a card from your own hand."),
      engineEvents: [],
    };
  }

  const legalTargets = legalMoveTargetsForCurrentPhase(rs, actor);
  if (!legalTargets.includes(intent.toPileId)) {
    return {
      valid: false,
      reason: whereCardsGo(legalTargets),
      engineEvents: [],
    };
  }

  const moveCardId = intent.cardId ?? intent.cardIds?.[0];
  if (moveCardId === undefined) {
    return {
      valid: false,
      reason: phrase("Choose a card first."),
      engineEvents: [],
    };
  }

  const card = getCardFromPile(state, fromExpected, moveCardId);
  if (!card) {
    return {
      valid: false,
      reason: phrase("That card isn't in your hand."),
      engineEvents: [],
    };
  }

  if (rs.phase === "kitty-partner-distribute3") {
    const targetSeat = asSeat(intent.toPileId.replace(/-hand$/, ""));
    if (!targetSeat) {
      return {
        valid: false,
        reason: phrase("Give the card to another player."),
        engineEvents: [],
      };
    }
    if (rs.exchange.partnerGivenTo.includes(targetSeat)) {
      return {
        valid: false,
        reason: phrase(
          "You have already given that player a card. Give this one to someone else."
        ),
        engineEvents: [],
      };
    }
  }

  if (rs.phase === "all-pass-exchange") {
    const steps = getAllPassExchangeSteps(rs.dealer, rs.dealNumber);
    const step = steps[rs.exchange.allPassExchangeIndex];
    if (
      !step ||
      step.actor !== actor ||
      intent.toPileId !== `${step.target}-hand`
    ) {
      return {
        valid: false,
        reason:
          step && step.actor === actor
            ? phrase("Give this card to {player}.", {
                player: seatRef(step.target),
              })
            : phrase("It's not your turn to pass a card yet."),
        engineEvents: [],
      };
    }
  }

  if (rs.phase === "play") {
    const currentTrick = rs.round.currentTrick;
    if (intent.toPileId !== "table") {
      return {
        valid: false,
        reason: phrase("Play your card to the table."),
        engineEvents: [],
      };
    }
    if (currentTrick.length > 0) {
      const leadSuit = currentTrick[0].suit;
      if (card.suit !== leadSuit) {
        const hasLeadSuit = state.piles[fromExpected].cards?.some(
          (c) => c.suit === leadSuit
        );
        if (hasLeadSuit) {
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
  }

  events.push({
    type: "move-cards",
    fromPileId: intent.fromPileId,
    toPileId: intent.toPileId,
    cardIds: [moveCardId],
  });

  if (rs.phase === "kitty-bidder-pass4") {
    const count = rs.exchange.bidderPassedCount + 1;
    const nextState: SkruuviRulesState = {
      ...rs,
      exchange: { ...rs.exchange, bidderPassedCount: count },
    };
    if (count >= 4) {
      nextState.phase = "kitty-partner-distribute3";
      withUiEvents(nextState, events, rs.mainPlayers!.partner);
      return { valid: true, engineEvents: events };
    }
    withUiEvents(nextState, events, actor);
    return { valid: true, engineEvents: events };
  }

  if (rs.phase === "kitty-partner-distribute3") {
    const targetSeat = asSeat(intent.toPileId.replace(/-hand$/, ""));
    const nextGiven = [...rs.exchange.partnerGivenTo, targetSeat!];
    const nextState: SkruuviRulesState = {
      ...rs,
      exchange: { ...rs.exchange, partnerGivenTo: nextGiven },
    };
    if (nextGiven.length >= 3) {
      nextState.phase = "extended-bidding";
      nextState.auction.consecutivePasses = 0;
      withUiEvents(nextState, events, rs.mainPlayers!.bidder);
      return { valid: true, engineEvents: events };
    }
    withUiEvents(nextState, events, actor);
    return { valid: true, engineEvents: events };
  }

  if (rs.phase === "kotka-pass4-out") {
    const count = rs.exchange.kotkaOutCount + 1;
    const nextState: SkruuviRulesState = {
      ...rs,
      exchange: { ...rs.exchange, kotkaOutCount: count },
    };
    if (count >= 4) {
      nextState.phase = "kotka-pass4-back";
      withUiEvents(nextState, events, rs.mainPlayers!.partner);
      return { valid: true, engineEvents: events };
    }
    withUiEvents(nextState, events, actor);
    return { valid: true, engineEvents: events };
  }

  if (rs.phase === "kotka-pass4-back") {
    const count = rs.exchange.kotkaBackCount + 1;
    const nextState: SkruuviRulesState = {
      ...rs,
      exchange: { ...rs.exchange, kotkaBackCount: count },
    };
    if (count >= 4) {
      nextState.phase = "extended-bidding";
      nextState.auction.consecutivePasses = 0;
      withUiEvents(nextState, events, rs.mainPlayers!.bidder);
      return { valid: true, engineEvents: events };
    }
    withUiEvents(nextState, events, actor);
    return { valid: true, engineEvents: events };
  }

  if (rs.phase === "defender-exchange-out") {
    const targetSeat = asSeat(intent.toPileId.replace(/-hand$/, ""));
    if (!targetSeat) {
      return {
        valid: false,
        reason: phrase("Give the card to another player."),
        engineEvents: [],
      };
    }
    const nextState: SkruuviRulesState = {
      ...rs,
      phase: "defender-exchange-back",
    };
    withUiEvents(nextState, events, partnerOfForDeal(rs.dealNumber, actor));
    return { valid: true, engineEvents: events };
  }

  if (rs.phase === "defender-exchange-back") {
    const targetSeat = asSeat(intent.toPileId.replace(/-hand$/, ""));
    if (!targetSeat) {
      return {
        valid: false,
        reason: phrase("Give the card to another player."),
        engineEvents: [],
      };
    }
    const nextState: SkruuviRulesState = {
      ...rs,
      phase: "doubling-def-left",
    };
    const declarer = rs.contract!.declarer!;
    const [firstDefender] = defendersClockwiseFrom(rs.dealNumber, declarer);
    withUiEvents(nextState, events, firstDefender);
    return { valid: true, engineEvents: events };
  }

  if (rs.phase === "all-pass-exchange") {
    const step = getAllPassExchangeSteps(rs.dealer, rs.dealNumber)[
      rs.exchange.allPassExchangeIndex
    ];
    if (!step) {
      return {
        valid: false,
        reason: "All-pass exchange step is out of range.",
        engineEvents: [],
      };
    }
    const nextIndex = rs.exchange.allPassExchangeIndex + 1;
    const nextState: SkruuviRulesState = {
      ...rs,
      exchange: {
        ...rs.exchange,
        allPassExchangeIndex: nextIndex,
      },
    };
    if (nextIndex >= 4) {
      nextState.phase = "all-pass-doubling";
      nextState.allPassDoublingPasses = 0;
      withUiEvents(nextState, events, rs.dealer);
      return { valid: true, engineEvents: events };
    }
    const nextActor = getAllPassExchangeSteps(rs.dealer, rs.dealNumber)[
      nextIndex
    ].actor;
    withUiEvents(nextState, events, nextActor);
    return { valid: true, engineEvents: events };
  }

  if (rs.phase === "play") {
    const trickCards = [
      ...rs.round.currentTrick,
      {
        cardId: card.id,
        player: actor,
        rank: card.rank,
        suit: card.suit,
      },
    ];

    if (trickCards.length < 4) {
      events.push(
        trickCaption(
          state,
          "table",
          trickCards.map((entry) => entry.player)
        )
      );
      const nextState: SkruuviRulesState = {
        ...rs,
        round: { ...rs.round, currentTrick: trickCards },
      };
      withUiEvents(nextState, events, nextSeat(rs.dealNumber, actor));
      return { valid: true, engineEvents: events };
    }

    const winner = determineTrickWinner(trickCards, rs.contract);
    const afterTrick = applyRoundTrickProgress(rs, trickCards, winner);
    const tableCardIds = (state.piles.table.cards ?? []).map((c) => c.id);
    const orderedIds = [...tableCardIds, card.id];
    events.push({
      type: "move-cards",
      fromPileId: "table",
      toPileId: "deck",
      cardIds: orderedIds as [number, ...number[]],
    });
    events.push(clearTrickCaption(state, "table"));
    events.push({
      type: "announce",
      text: phrase("{player} takes trick {n}.", {
        player: seatRef(winner),
        n: rs.round.trickNumber,
      }),
      anchor: { type: "pile", pileId: "table" },
    });

    if (afterTrick.round.trickNumber > 13) {
      finishRound(state, afterTrick, events);
      return { valid: true, engineEvents: events };
    }

    withUiEvents(afterTrick, events, winner);
    return { valid: true, engineEvents: events };
  }

  return {
    valid: false,
    reason: phrase("That isn't possible right now."),
    engineEvents: [],
  };
};

const listLegalIntentsForPlayer: GameRuleModule["listLegalIntentsForPlayer"] = (
  state: ValidationState,
  playerId: string
) => {
  const rs = getRulesState(state.rulesState);
  const gameId = state.gameId;
  if (!isSeat(playerId)) return [];
  const seat = playerId as Seat;
  const intents: ClientIntent[] = [];

  const current = asSeat(state.currentPlayer ?? "");
  const canActInSetup =
    rs.phase === "setup" && !isOver(state) && (!current || current === seat);
  if (canActInSetup) {
    const candidate: ClientIntent = {
      type: "action",
      gameId,
      playerId: seat,
      action: "start-game",
    };
    if (validate(state, candidate).valid) intents.push(candidate);
    return intents;
  }

  if (isOver(state) || current !== seat) return [];

  const actionPhases = new Set<SkruuviPhase>([
    "auction",
    "extended-bidding",
    "doubling-def-left",
    "doubling-def-right",
    "redouble-first",
    "redouble-second",
    "all-pass-doubling",
    "all-pass-redouble-first",
    "all-pass-redouble-second",
    "ready-auction",
    "ready-kitty",
    "ready-contract",
  ]);

  if (actionPhases.has(rs.phase)) {
    const possibleActions = [
      "pass",
      "double",
      "redouble",
      READY_ACTION,
      ...Array.from({ length: 7 }, (_, i) =>
        ["misere", "spades", "clubs", "diamonds", "hearts", "grand"].map(
          (denom) => bidActionId(i + 1, denom as Denomination)
        )
      ).flat(),
    ];

    for (const action of possibleActions) {
      const candidate: ClientIntent = {
        type: "action",
        gameId,
        playerId: seat,
        action,
      };
      if (validate(state, candidate).valid) intents.push(candidate);
    }
    return intents;
  }

  const handPileId = `${seat}-hand`;
  const hand = state.piles[handPileId];
  if (!hand?.cards || hand.cards.length === 0) {
    if (rs.phase === "play") {
      const candidate: ClientIntent = {
        type: "action",
        gameId,
        playerId: seat,
        action: "continue-play",
      };
      if (validate(state, candidate).valid) intents.push(candidate);
    }
    return intents;
  }

  const targets = legalMoveTargetsForCurrentPhase(rs, seat);
  for (const targetPileId of targets) {
    for (const card of hand.cards) {
      const candidate: ClientIntent = {
        type: "move",
        gameId,
        playerId: seat,
        fromPileId: handPileId,
        toPileId: targetPileId,
        cardId: card.id,
      };
      if (validate(state, candidate).valid) intents.push(candidate);
    }
  }

  return intents;
};

/** A call in the auction history as a bidding card reads: "3♠", "Pass". */
function callLabel(call: string): Text {
  const bid = call.match(/^(\d+)-(\w+)$/);
  if (bid) {
    const denomination = bid[2] as Denomination;
    if (denomination === "misere") return phrase("{n} Misère", { n: bid[1] });
    if (denomination === "grand") return phrase("{n} Grand", { n: bid[1] });
    return `${bid[1]}${denominationLabel(denomination)}`;
  }
  if (call === "pass") return phrase("Pass");
  return call.charAt(0).toUpperCase() + call.slice(1);
}

/**
 * The round with its unplayed tricks shared at the contract's par rate.
 * Counted as it stands, a contract with few tricks played reads as many
 * undertricks; shared at par, the deal reads as made until the tricks
 * taken stray from it, and each trick moves the reading.
 */
function withParTricks(rs: SkruuviRulesState): SkruuviRulesState {
  const contract = rs.contract;
  if (!contract || contract.allPass) return rs;
  const { tricksNS, tricksEW } = rs.round;
  const remaining = Math.max(0, 13 - tricksNS - tricksEW);
  const par =
    (contract.denomination === "misere"
      ? 7 - contract.level
      : 6 + contract.level) / 13;
  const mainShare = contract.side === "NS" ? par : 1 - par;
  return {
    ...rs,
    round: {
      ...rs.round,
      tricksNS: tricksNS + remaining * mainShare,
      tricksEW: tricksEW + remaining * (1 - mainShare),
    },
  };
}

export const skruuviRules: GameRuleModule = {
  deriveDisplay(state: ValidationState) {
    const rs = getRulesState(state.rulesState);
    return {
      actions: skruuviActions(state, rs, state.currentPlayer),
      scoreboards: buildScoreboards(rs),
    };
  },

  evaluateForSeat(state, seat) {
    if (!isSeat(seat)) return 0.5;
    const rs = getRulesState(state.rulesState);
    // The match score plus the deal as finishRound would score it.
    const deltas =
      rs.phase === "play" ? computeSeatDeltas(withParTricks(rs)).deltas : null;
    const worth = (s: Seat) => (rs.scores[s] ?? 0) + (deltas?.[s] ?? 0);
    // Partners score alike within a deal, so measure against the other side.
    const best = Math.max(
      ...SEATS.filter(
        (s) =>
          sideOfForDeal(rs.dealNumber, s) !== sideOfForDeal(rs.dealNumber, seat)
      ).map(worth)
    );
    return standingFromLead(worth(seat) - best, 40);
  },

  deriveSeatCallsForView(gameState) {
    const { phase, auction } = getRulesState(gameState.rulesState);
    if (phase === "setup" || phase === "play") return {};
    const calls: Record<string, Text[]> = {};
    for (const { player, call } of auction.history) {
      (calls[player] ??= []).push(callLabel(call));
    }
    return calls;
  },

  deriveTurnPromptForView(gameState) {
    const rs = getRulesState(gameState.rulesState);
    if (rs.phase === "auction")
      return rs.mode === "kitty" || rs.mode === "kotka"
        ? phrase("place your bid ({mode} deal, dealer {dealer})", {
            mode: formatDealMode(rs.mode),
            dealer: rs.dealer,
          })
        : phrase("place your bid");
    if (rs.phase === "extended-bidding") return phrase("place your bid");
    if (rs.phase === "kitty-bidder-pass4")
      return phrase("pass four cards to your partner");
    if (rs.phase === "kitty-partner-distribute3")
      return phrase("give one card to each other player");
    const contract = formatContractSummary(rs) ?? "";
    if (rs.phase === "ready-auction")
      return phrase("{contract} Look over the bidding, then press Ready", {
        contract,
      });
    if (rs.phase === "ready-kitty")
      return phrase(
        "{player} takes the kitty. Look it over, then press Ready",
        {
          player: rs.mainPlayers?.bidder ? seatRef(rs.mainPlayers?.bidder) : "",
        }
      );
    if (rs.phase === "ready-contract")
      return phrase(
        "{contract} {player} leads. Look it over, then press Ready",
        { contract, player: rs.readyLeader ? seatRef(rs.readyLeader) : "" }
      );
    return null;
  },

  deriveSeatOrderForView(gameState) {
    const { dealNumber } = getRulesState(gameState.rulesState);
    return [...seatOrderForDeal(dealNumber)];
  },

  deriveSeatStatusForView(gameState) {
    const { scores } = getRulesState(gameState.rulesState);
    return seatNotes(
      gameState.players.map((player) => player.id),
      (seatId) => points(scores[seatId as Seat] ?? 0)
    );
  },
  validate,
  listLegalIntentsForPlayer,
};

export const skruuviPlugin: GamePlugin = {
  id: "skruuvi",
  ruleModule: skruuviRules,
  validationHints: {
    sharedPileIds: ["deck", "table"],
    isPileAlwaysVisibleToRules: (pileId) => pileId.endsWith("-hand"),
  },
};

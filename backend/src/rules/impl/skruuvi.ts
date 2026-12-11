import { isOver } from "../../../../shared/outcome.js";
import type { GamePlugin, GameRuleModule } from "../interface.js";
import type { ValidationState } from "../../validation-state.js";
import type {
  ActionCell,
  ActionGrid,
  ClientIntent,
  GameLogEntry,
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
  isPhrase,
  phrase,
  seatRef,
  seatText,
  type Phrase,
  type PhraseParam,
  type Text,
} from "../../../../shared/phrase.js";
import { clearTrickCaption, trickCaption } from "../util/tricks.js";

const SEATS = ["N", "E", "S", "W"] as const;
const TOTAL_DEALS = 24;

type Seat = (typeof SEATS)[number];
type Partnership = "NS" | "EW";
type GameMode = "kitty" | "kotka" | "bolshevik";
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
  | "bolshevik-auction"
  | "bolshevik-bidder-choice"
  | "bolshevik-bidder-distribute3"
  | "bolshevik-contract-choice"
  | "bolshevik-doubling"
  | "bolshevik-redouble"
  | "ready-auction"
  | "ready-kitty"
  | "ready-bolshevik"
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

interface BolshevikSetState {
  active: boolean;
  dealsPlayed: number;
  declarersPlayed: Seat[];
  rawScores: Record<Seat, number>;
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
    firstBidLevel: number | null;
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
    bolshevikGivenTo: Seat[];
    bolshevikPasses: number;
    bolshevikDoubler: Seat | null;
    bolshevikAuctionIndex: number;
    bolshevikBidders: Seat[];
    bolshevikChoiceIndex: number;
    partnerSignalSuit: Record<Seat, string | null>;
    kittyBidderPacket: number[];
    kotkaOutPacket: number[];
    kotkaBackPacket: number[];
  };
  allPassDoublingPasses: number;
  bolshevik: BolshevikSetState;
  /** A match holds at most one Bolshevik set, so it always reaches its last deal. */
  bolshevikSetPlayed: boolean;
  penalties: Record<Seat, number>;
  ready?: Record<string, boolean>;
  readyLeader?: Seat;
}

interface InfractionPenalty {
  seat: Seat;
  points: number;
  text: Text;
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

function seatIndex(seat: Seat): number {
  return SEATS.indexOf(seat);
}

function nextSeat(seat: Seat): Seat {
  return SEATS[(seatIndex(seat) + 1) % SEATS.length];
}

function prevSeat(seat: Seat): Seat {
  return SEATS[(seatIndex(seat) + SEATS.length - 1) % SEATS.length];
}

function partnerOf(seat: Seat): Seat {
  if (seat === "N") return "S";
  if (seat === "S") return "N";
  if (seat === "E") return "W";
  return "E";
}

function normalSessionIndexForDeal(dealNumber: number): number {
  if (dealNumber <= 0) return 0;
  return Math.min(2, Math.floor((dealNumber - 1) / 8));
}

function partnerOfForDeal(dealNumber: number, seat: Seat): Seat {
  const session = normalSessionIndexForDeal(dealNumber);
  if (session === 0) return partnerOf(seat);
  if (session === 1) {
    if (seat === "N") return "E";
    if (seat === "E") return "N";
    if (seat === "S") return "W";
    return "S";
  }
  if (seat === "N") return "W";
  if (seat === "W") return "N";
  if (seat === "E") return "S";
  return "E";
}

function sideOfForDeal(dealNumber: number, seat: Seat): Partnership {
  const teamA = new Set<Seat>(["N", partnerOfForDeal(dealNumber, "N")]);
  return teamA.has(seat) ? "NS" : "EW";
}

function seatsForSide(dealNumber: number, side: Partnership): Seat[] {
  return SEATS.filter((seat) => sideOfForDeal(dealNumber, seat) === side);
}

function defendersClockwiseFrom(declarer: Seat, partner: Seat): [Seat, Seat] {
  const defenders = new Set<Seat>(
    SEATS.filter((seat) => seat !== declarer && seat !== partner)
  );
  const order: Seat[] = [];
  let cursor = nextSeat(declarer);
  while (order.length < 2) {
    if (defenders.has(cursor)) {
      order.push(cursor);
    }
    cursor = nextSeat(cursor);
  }
  return [order[0], order[1]];
}

function nextMainClockwiseFrom(
  start: Seat,
  bidder: Seat,
  partner: Seat
): Seat | null {
  let cursor = nextSeat(start);
  for (let i = 0; i < 4; i++) {
    if (cursor === bidder || cursor === partner) return cursor;
    cursor = nextSeat(cursor);
  }
  return null;
}

function bolshevikDefenderOrder(declarer: Seat): [Seat, Seat, Seat] {
  const right = prevSeat(declarer);
  const opposite = prevSeat(right);
  const left = nextSeat(declarer);
  return [right, opposite, left];
}

function bolshevikAuctionOrder(rs: SkruuviRulesState): Seat[] {
  const alreadyDeclared = new Set<Seat>(rs.bolshevik.declarersPlayed);
  const order: Seat[] = [];
  let cursor = rs.dealer;
  for (let i = 0; i < 4; i++) {
    if (!alreadyDeclared.has(cursor)) {
      order.push(cursor);
    }
    cursor = nextSeat(cursor);
  }
  return order;
}

function bolshevikSessionCanContinue(rs: SkruuviRulesState): boolean {
  return (
    rs.bolshevik.dealsPlayed < 8 && rs.bolshevik.declarersPlayed.length < 4
  );
}

function isForcedBolshevikDeal(rs: SkruuviRulesState): boolean {
  const remainingDeals = 8 - rs.bolshevik.dealsPlayed;
  const remainingPlayers = 4 - rs.bolshevik.declarersPlayed.length;
  return remainingDeals > 0 && remainingDeals === remainingPlayers;
}

function buildEmptyBolshevikSet(): BolshevikSetState {
  return {
    active: false,
    dealsPlayed: 0,
    declarersPlayed: [],
    rawScores: { N: 0, E: 0, S: 0, W: 0 },
  };
}

function buildEmptyPenaltyMap(): Record<Seat, number> {
  return { N: 0, E: 0, S: 0, W: 0 };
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
      firstBidLevel: null,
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
      bolshevikGivenTo: [],
      bolshevikPasses: 0,
      bolshevikDoubler: null,
      bolshevikAuctionIndex: 0,
      bolshevikBidders: [],
      bolshevikChoiceIndex: 0,
      partnerSignalSuit: { N: null, E: null, S: null, W: null },
      kittyBidderPacket: [],
      kotkaOutPacket: [],
      kotkaBackPacket: [],
    },
    allPassDoublingPasses: 0,
    bolshevik: buildEmptyBolshevikSet(),
    bolshevikSetPlayed: false,
    penalties: buildEmptyPenaltyMap(),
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
    exchange: {
      ...base.exchange,
      ...(obj.exchange ?? {}),
      partnerSignalSuit: {
        ...base.exchange.partnerSignalSuit,
        ...(obj.exchange?.partnerSignalSuit ?? {}),
      },
      kittyBidderPacket: Array.isArray(obj.exchange?.kittyBidderPacket)
        ? obj.exchange!.kittyBidderPacket
        : base.exchange.kittyBidderPacket,
      kotkaOutPacket: Array.isArray(obj.exchange?.kotkaOutPacket)
        ? obj.exchange!.kotkaOutPacket
        : base.exchange.kotkaOutPacket,
      kotkaBackPacket: Array.isArray(obj.exchange?.kotkaBackPacket)
        ? obj.exchange!.kotkaBackPacket
        : base.exchange.kotkaBackPacket,
      bolshevikBidders: Array.isArray(obj.exchange?.bolshevikBidders)
        ? obj.exchange!.bolshevikBidders
        : base.exchange.bolshevikBidders,
    },
    bolshevik: {
      ...base.bolshevik,
      ...(obj.bolshevik ?? {}),
      rawScores: {
        ...base.bolshevik.rawScores,
        ...(obj.bolshevik?.rawScores ?? {}),
      },
      declarersPlayed: Array.isArray(obj.bolshevik?.declarersPlayed)
        ? obj.bolshevik!.declarersPlayed
        : base.bolshevik.declarersPlayed,
    },
    penalties: { ...base.penalties, ...(obj.penalties ?? {}) },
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
  fromSeat: Seat,
  blockedSeats: Set<Seat>
): Seat | null {
  let probe = nextSeat(fromSeat);
  for (let i = 0; i < SEATS.length; i++) {
    if (!blockedSeats.has(probe) && handCardCount(state, probe) > 0) {
      return probe;
    }
    probe = nextSeat(probe);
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

function getCardById(
  state: ValidationState,
  cardId: number
): { id: number; rank: string; suit: string } | null {
  return state.allCards[cardId] ?? null;
}

function isPacketConventionCompliant(
  state: ValidationState,
  cardIds: number[]
): boolean {
  if (cardIds.length !== 4) return false;
  const resolved: Array<{ id: number; rank: string; suit: string }> = [];
  for (const id of cardIds) {
    const card = getCardById(state, id);
    if (!card) return false;
    resolved.push(card);
  }

  const runs: Array<Array<{ rank: string; suit: string }>> = [];
  for (const card of resolved) {
    const current = runs[runs.length - 1];
    if (!current || current[0].suit !== card.suit) {
      runs.push([{ rank: card.rank, suit: card.suit }]);
      continue;
    }
    current.push({ rank: card.rank, suit: card.suit });
  }

  const runLengths = runs.map((run) => run.length);
  const shapeOk =
    (runLengths.length === 1 && runLengths[0] === 4) ||
    (runLengths.length === 2 &&
      ((runLengths[0] === 3 && runLengths[1] === 1) ||
        (runLengths[0] === 1 && runLengths[1] === 3)));
  if (!shapeOk) return false;

  for (const run of runs) {
    for (let i = 1; i < run.length; i++) {
      if ((RANK_VALUE[run[i - 1].rank] ?? 0) < (RANK_VALUE[run[i].rank] ?? 0)) {
        return false;
      }
    }
  }

  return true;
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
  const left = nextSeat(dealer);
  const right = prevSeat(dealer);
  const dealerPartner = partnerOfForDeal(dealNumber, dealer);
  // Every seat gives one card to its partner: left of the dealer, the
  // dealer's partner, the dealer, then the seat left over. Partners sit next
  // to each other after deal 8, where the dealer's partner may be the left
  // seat, so each seat is listed once.
  const order = [left, dealerPartner, dealer, right, nextSeat(left)];
  return order
    .filter((seat, index) => order.indexOf(seat) === index)
    .map((actor) => ({ actor, target: partnerOfForDeal(dealNumber, actor) }));
}

function formatDealMode(mode: GameMode | null): Text {
  if (mode === "kitty") return phrase("Kitty");
  if (mode === "kotka") return phrase("Kotka");
  if (mode === "bolshevik") return phrase("Bolshevik");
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
  "bolshevik-auction": phrase("Bolshevik bids"),
  "bolshevik-bidder-choice": phrase("Bolshevik bids"),
  "bolshevik-bidder-distribute3": phrase("Handing out 3 cards"),
  "bolshevik-contract-choice": phrase("Choosing contract"),
  "bolshevik-doubling": phrase("Doubling"),
  "bolshevik-redouble": phrase("Redoubling"),
  "ready-auction": phrase("Getting ready"),
  "ready-kitty": phrase("Getting ready"),
  "ready-bolshevik": phrase("Getting ready"),
  "ready-contract": phrase("Getting ready"),
  play: phrase("Playing"),
};

function formatPhase(phase: SkruuviPhase): Text {
  return PHASE_NAMES[phase] ?? phase;
}

function addInfractionPenalty(
  rs: SkruuviRulesState,
  seat: Seat,
  points: number
): SkruuviRulesState {
  return {
    ...rs,
    penalties: {
      ...rs.penalties,
      [seat]: (rs.penalties[seat] ?? 0) + points,
    },
  };
}

function withInfractionPenalty(
  rs: SkruuviRulesState,
  penalty: InfractionPenalty | null,
  events: EngineEvent[]
): SkruuviRulesState {
  if (!penalty) return rs;
  events.push({
    type: "announce",
    text: phrase("{infraction} {player} loses {points} points.", {
      infraction: penalty.text,
      player: seatRef(penalty.seat),
      points: penalty.points,
    }),
    anchor: { type: "screen" },
  });
  return addInfractionPenalty(rs, penalty.seat, penalty.points);
}

function sideLabelForSeat(rs: SkruuviRulesState, seat: Seat): Text {
  if (rs.mode === "bolshevik" && rs.contract?.declarer) {
    return rs.contract.declarer === seat ? phrase("Solo") : phrase("Def");
  }
  const partner =
    rs.dealNumber <= 0
      ? partnerOf(seat)
      : partnerOfForDeal(rs.dealNumber, seat);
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

function buildStartActions(
  rs: SkruuviRulesState,
  currentPlayer: string | null
): ActionGrid {
  if (!currentPlayer) return { rows: 0, cols: 0, cells: [] };
  if (rs.bolshevik.active) {
    const canStart = bolshevikSessionCanContinue(rs);
    return {
      rows: 1,
      cols: 1,
      cells: [
        {
          id: "start-bolshevik-deal",
          label: phrase("Start Bolshevik deal"),
          enabled: canStart,
          row: 0,
          col: 0,
        },
      ],
    };
  }
  const startDeal = {
    id: "start-game",
    label: phrase("Start deal"),
    enabled: true,
    row: 0,
    col: 0,
  };
  if (rs.bolshevikSetPlayed) return { rows: 1, cols: 1, cells: [startDeal] };
  return {
    rows: 1,
    cols: 2,
    cells: [
      startDeal,
      {
        id: "start-bolshevik-set",
        label: phrase("Start Bolshevik set"),
        enabled: true,
        row: 0,
        col: 1,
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
  const passEnabled =
    !isExtended || (rs.auction.highestBid?.level ?? 0) >= minFinal;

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

function buildBolshevikAuctionActions(
  rs: SkruuviRulesState,
  currentPlayer: Seat
): ActionGrid {
  const alreadyPlayed = rs.bolshevik.declarersPlayed.includes(currentPlayer);
  return {
    rows: 1,
    cols: 2,
    cells: [
      { id: "pass", label: phrase("Pass"), enabled: true, row: 0, col: 0 },
      {
        id: "bolshevik",
        label: phrase("Bolshevik"),
        enabled: !alreadyPlayed,
        row: 0,
        col: 1,
      },
    ],
  };
}

function buildBolshevikChoiceActions(): ActionGrid {
  return {
    rows: 1,
    cols: 2,
    cells: [
      { id: "pass", label: phrase("Pass"), enabled: true, row: 0, col: 0 },
      {
        id: "bolshevik",
        label: phrase("Bolshevik"),
        enabled: true,
        row: 0,
        col: 1,
      },
    ],
  };
}

function buildBolshevikContractActions(): ActionGrid {
  const cells: ActionCell[] = [
    {
      id: "pass",
      label: phrase("{n} Misère", { n: 7 }),
      enabled: true,
      row: 0,
      col: 0,
    },
    { id: "bid:7:spades", label: "7 ♠️", enabled: true, row: 0, col: 1 },
    { id: "bid:7:clubs", label: "7 ♣️", enabled: true, row: 0, col: 2 },
    { id: "bid:7:diamonds", label: "7 ♦️", enabled: true, row: 0, col: 3 },
    { id: "bid:7:hearts", label: "7 ♥️", enabled: true, row: 0, col: 4 },
    {
      id: "bid:7:grand",
      label: phrase("{n} Grand", { n: 7 }),
      enabled: true,
      row: 0,
      col: 5,
    },
  ];
  return { rows: 1, cols: 6, cells };
}

function isReadyPhase(phase: SkruuviPhase): boolean {
  return (
    phase === "ready-auction" ||
    phase === "ready-kitty" ||
    phase === "ready-bolshevik" ||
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
    actions = buildStartActions(rs, currentPlayer);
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
    rs.phase === "bolshevik-auction" &&
    currentPlayer &&
    isSeat(currentPlayer)
  ) {
    actions = buildBolshevikAuctionActions(rs, currentPlayer);
  } else if (rs.phase === "bolshevik-bidder-choice") {
    actions = buildBolshevikChoiceActions();
  } else if (rs.phase === "bolshevik-contract-choice") {
    actions = buildBolshevikContractActions();
  } else if (rs.phase === "bolshevik-doubling") {
    actions = buildDoubleActions(true, false);
  } else if (rs.phase === "bolshevik-redouble") {
    actions = buildDoubleActions(false, true);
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
  rs: SkruuviRulesState,
  requestedMode?: GameMode
): ValidationResult {
  const seatError = ensureSkruuviSeats(state);
  if (seatError) {
    return { valid: false, reason: seatError, engineEvents: [] };
  }

  const isBolshevik = requestedMode === "bolshevik" || rs.bolshevik.active;
  const nextDealNumber = isBolshevik ? rs.dealNumber : rs.dealNumber + 1;
  const nextBolshevikDeal = isBolshevik ? rs.bolshevik.dealsPlayed + 1 : 0;
  const mode = isBolshevik ? "bolshevik" : modeForDeal(nextDealNumber);
  const cardsPerPlayer = mode === "kitty" ? 12 : 13;
  const resolvedCardsPerPlayer = mode === "bolshevik" ? 12 : cardsPerPlayer;
  const dealer = rs.dealer;
  const startSeat = nextSeat(dealer);

  const events: EngineEvent[] = [];
  events.push(...gatherAllCards(state));

  const shuffleDealNumber = isBolshevik
    ? 100 + nextBolshevikDeal
    : nextDealNumber;
  const shuffled = shuffleAllCards(state, shuffleDealNumber, "SKRUUVI", {
    useCurrentDeckIfFull: false,
  });

  const targets: Seat[] = [];
  let s: Seat = startSeat;
  for (let i = 0; i < 4; i++) {
    targets.push(s);
    s = nextSeat(s);
  }

  const dealTargets = targets.map((seat) => `${seat}-hand`);
  const { events: dealEvents } = distributeRoundRobin(
    shuffled,
    dealTargets,
    resolvedCardsPerPlayer
  );
  events.push(...dealEvents);

  const nextRulesState: SkruuviRulesState = {
    ...rs,
    hasDealt: true,
    phase: isBolshevik ? "bolshevik-auction" : "auction",
    dealNumber: nextDealNumber,
    mode,
    result: null,
    auction: {
      history: [],
      highestBid: null,
      consecutivePasses: 0,
      totalCalls: 0,
      firstBidLevel: null,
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
      bolshevikGivenTo: [],
      bolshevikPasses: 0,
      bolshevikDoubler: null,
      bolshevikAuctionIndex: 0,
      bolshevikBidders: [],
      bolshevikChoiceIndex: 0,
      partnerSignalSuit: { N: null, E: null, S: null, W: null },
      kittyBidderPacket: [],
      kotkaOutPacket: [],
      kotkaBackPacket: [],
    },
    allPassDoublingPasses: 0,
    penalties: buildEmptyPenaltyMap(),
    lastDealDelta: { N: 0, E: 0, S: 0, W: 0 },
    bolshevik: isBolshevik
      ? {
          ...rs.bolshevik,
          active: true,
          dealsPlayed: nextBolshevikDeal,
        }
      : rs.bolshevik,
    recap: [
      isBolshevik
        ? phrase("Bolshevik deal {n} started, dealer {dealer}.", {
            n: nextBolshevikDeal,
            dealer,
          })
        : phrase("Deal {n} started ({mode}), dealer {dealer}.", {
            n: nextDealNumber,
            mode: formatDealMode(mode),
            dealer,
          }),
    ],
  };

  const bolshevikActor = isBolshevik
    ? (bolshevikAuctionOrder(nextRulesState)[0] ?? null)
    : null;
  withUiEvents(nextRulesState, events, isBolshevik ? bolshevikActor : dealer);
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
  bolshevikRaw: boolean;
} {
  const contract = rs.contract;
  if (!contract) {
    return {
      deltas: { N: 0, E: 0, S: 0, W: 0 },
      summary: phrase("No contract."),
      bolshevikRaw: false,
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
      bolshevikRaw: false,
    };
  }

  if (rs.mode === "bolshevik" && contract.declarer) {
    const declarer = contract.declarer;
    const defenders = SEATS.filter((seat) => seat !== declarer);
    const declarerTricks = rs.round.tricksNS;
    const component = computeContractComponent(contract, declarerTricks);
    const declarerDelta =
      component + (rs.round.acePenaltyEW - rs.round.acePenaltyNS);
    const eachDefender = -declarerDelta / 3;
    const result: Record<Seat, number> = { ...zero };
    result[declarer] = declarerDelta;
    for (const defender of defenders) {
      result[defender] = eachDefender;
    }
    return {
      deltas: result,
      summary:
        declarerTricks === 1
          ? phrase(
              "{level} {denomination} x{multiplier}, Bolshevik by {player}: won {n} trick.",
              {
                level: contract.level,
                denomination: denominationLabel(contract.denomination),
                multiplier: contract.multiplier,
                player: declarer,
                n: declarerTricks,
              }
            )
          : phrase(
              "{level} {denomination} x{multiplier}, Bolshevik by {player}: won {n} tricks.",
              {
                level: contract.level,
                denomination: denominationLabel(contract.denomination),
                multiplier: contract.multiplier,
                player: declarer,
                n: declarerTricks,
              }
            ),
      bolshevikRaw: true,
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
    bolshevikRaw: false,
  };
}

function determineWinner(scores: Record<Seat, number>): Seat | null {
  const ranked = [...SEATS].sort((a, b) => (scores[b] ?? 0) - (scores[a] ?? 0));
  if ((scores[ranked[0]] ?? 0) === (scores[ranked[1]] ?? 0)) {
    return null;
  }
  return ranked[0];
}

/** "A, B, C": each item a phrase param, so seats in it stay seat refs. */
function listOf(items: PhraseParam[]): PhraseParam {
  return items.reduce((a, b) => phrase("{a}, {b}", { a, b }));
}

/** A seat and its score change, as in "N -5". */
const seatScore = (seat: Seat, score: string): Phrase =>
  phrase("{player} {score}", { player: seatRef(seat), score });

function finishRound(
  state: ValidationState,
  rs: SkruuviRulesState,
  events: EngineEvent[]
) {
  const { deltas, summary, bolshevikRaw } = computeSeatDeltas(rs);
  const sideNs = seatsForSide(rs.dealNumber, "NS");
  const sideEw = seatsForSide(rs.dealNumber, "EW");
  const nsValue = sideNs.length > 0 ? (deltas[sideNs[0]] ?? 0) : 0;
  const ewValue = sideEw.length > 0 ? (deltas[sideEw[0]] ?? 0) : 0;

  let nextScores: Record<Seat, number> = { ...rs.scores };
  let lastDealDelta: Record<Seat, number> = { ...deltas };
  let nextBolshevik: BolshevikSetState = { ...rs.bolshevik };
  let resultText: Text = phrase("Deal {n} scored: NS {ns}, EW {ew}.", {
    n: rs.dealNumber,
    ns: nsValue >= 0 ? `+${nsValue}` : String(nsValue),
    ew: ewValue >= 0 ? `+${ewValue}` : String(ewValue),
  });
  // rulesState keeps `resultText` and `summary` as saved games recorded them;
  // what is announced names each seat with seatRef.

  if (bolshevikRaw) {
    nextBolshevik = {
      ...nextBolshevik,
      rawScores: {
        N: (nextBolshevik.rawScores.N ?? 0) + (deltas.N ?? 0),
        E: (nextBolshevik.rawScores.E ?? 0) + (deltas.E ?? 0),
        S: (nextBolshevik.rawScores.S ?? 0) + (deltas.S ?? 0),
        W: (nextBolshevik.rawScores.W ?? 0) + (deltas.W ?? 0),
      },
    };

    if (
      rs.contract?.declarer &&
      !nextBolshevik.declarersPlayed.includes(rs.contract.declarer)
    ) {
      nextBolshevik.declarersPlayed = [
        ...nextBolshevik.declarersPlayed,
        rs.contract.declarer,
      ];
    }

    const setComplete =
      nextBolshevik.declarersPlayed.length >= 4 ||
      nextBolshevik.dealsPlayed >= 8;

    if (setComplete) {
      const normalized: Record<Seat, number> = {
        N: nextBolshevik.rawScores.N / 3,
        E: nextBolshevik.rawScores.E / 3,
        S: nextBolshevik.rawScores.S / 3,
        W: nextBolshevik.rawScores.W / 3,
      };
      nextScores = {
        N: (rs.scores.N ?? 0) + normalized.N,
        E: (rs.scores.E ?? 0) + normalized.E,
        S: (rs.scores.S ?? 0) + normalized.S,
        W: (rs.scores.W ?? 0) + normalized.W,
      };
      lastDealDelta = normalized;
      const plus = (n: number) => (n >= 0 ? `+${n}` : String(n));
      resultText = phrase("Bolshevik set scored: N {n}, E {e}, S {s}, W {w}.", {
        n: plus(normalized.N),
        e: plus(normalized.E),
        s: plus(normalized.S),
        w: plus(normalized.W),
      });
      nextBolshevik = buildEmptyBolshevikSet();
    } else {
      lastDealDelta = { N: 0, E: 0, S: 0, W: 0 };
      resultText = phrase(
        "Bolshevik deal {n} noted. The set is scored when it ends.",
        { n: nextBolshevik.dealsPlayed }
      );
    }
  } else {
    nextScores = {
      N: (rs.scores.N ?? 0) + (deltas.N ?? 0),
      E: (rs.scores.E ?? 0) + (deltas.E ?? 0),
      S: (rs.scores.S ?? 0) + (deltas.S ?? 0),
      W: (rs.scores.W ?? 0) + (deltas.W ?? 0),
    };
  }

  const roundSummary = phrase("{summary} {result}", {
    summary,
    result: resultText,
  });
  const penalised = SEATS.filter((seat) => (rs.penalties[seat] ?? 0) > 0);
  if (penalised.length > 0) {
    for (const seat of SEATS) {
      const penalty = rs.penalties[seat] ?? 0;
      if (penalty > 0) {
        nextScores[seat] = (nextScores[seat] ?? 0) - penalty;
        lastDealDelta[seat] = (lastDealDelta[seat] ?? 0) - penalty;
      }
    }
  }

  // The deal's summary and result stay in the recap and the scores; only
  // the penalties have nowhere else to be read.
  if (penalised.length > 0) {
    events.push({
      type: "announce",
      text: phrase("Penalties: {penalties}.", {
        penalties: listOf(
          penalised.map((seat) => seatScore(seat, `-${rs.penalties[seat]}`))
        ),
      }),
      anchor: { type: "screen" },
    });
  }

  const finishedGame = !nextBolshevik.active && rs.dealNumber >= TOTAL_DEALS;
  if (finishedGame) {
    const winner = determineWinner(nextScores);
    const endState: SkruuviRulesState = {
      ...rs,
      hasDealt: false,
      phase: "setup",
      scores: nextScores,
      lastDealDelta,
      result: resultText,
      bolshevik: nextBolshevik,
      penalties: buildEmptyPenaltyMap(),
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

  const nextDealer = nextSeat(rs.dealer);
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
      firstBidLevel: null,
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
      bolshevikGivenTo: [],
      bolshevikPasses: 0,
      bolshevikDoubler: null,
      bolshevikAuctionIndex: 0,
      bolshevikBidders: [],
      bolshevikChoiceIndex: 0,
      partnerSignalSuit: { N: null, E: null, S: null, W: null },
      kittyBidderPacket: [],
      kotkaOutPacket: [],
      kotkaBackPacket: [],
    },
    allPassDoublingPasses: 0,
    bolshevik: nextBolshevik,
    penalties: buildEmptyPenaltyMap(),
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
  const winnerSide =
    rs.mode === "bolshevik" && rs.contract?.declarer
      ? rs.contract.declarer === winner
        ? "NS"
        : "EW"
      : sideOfForDeal(rs.dealNumber, winner);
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
  if (rs.phase === "bolshevik-bidder-distribute3") {
    if (!rs.contract?.declarer) return [];
    if (player !== rs.contract.declarer) return [];
    const used = new Set<Seat>(rs.exchange.bolshevikGivenTo);
    const defenders = SEATS.filter((seat) => seat !== rs.contract!.declarer);
    return defenders
      .filter((seat) => !used.has(seat))
      .map((seat) => `${seat}-hand`);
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
    actions = buildStartActions(rs, currentPlayer);
  } else if (isReadyPhase(rs.phase)) {
    actions = readyGrid();
  } else if (rs.phase === "bolshevik-auction") {
    actions = buildBolshevikAuctionActions(rs, currentPlayer);
  } else if (rs.phase === "bolshevik-bidder-choice") {
    actions = buildBolshevikChoiceActions();
  } else if (rs.phase === "bolshevik-contract-choice") {
    actions = buildBolshevikContractActions();
  } else if (rs.phase === "bolshevik-doubling") {
    actions = buildDoubleActions(true, false);
  } else if (rs.phase === "bolshevik-redouble") {
    actions = buildDoubleActions(false, true);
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

function enterBolshevikBid(
  state: ValidationState,
  rs: SkruuviRulesState,
  events: EngineEvent[],
  declarer: Seat,
  announceText: Text
): ValidationResult {
  const kittyCards = state.piles.deck.cards?.map((card) => card.id) ?? [];
  if (kittyCards.length !== 4) {
    return {
      valid: false,
      reason: phrase(
        "This Bolshevik deal can't go on: the kitty should hold 4 cards."
      ),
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
  events.push({
    type: "move-cards",
    fromPileId: "table",
    toPileId: `${declarer}-hand`,
    cardIds: kittyCards as [number, ...number[]],
  });
  events.push({
    type: "announce",
    text: announceText,
    anchor: { type: "screen" },
  });

  const nextState: SkruuviRulesState = {
    ...rs,
    mainPlayers: { bidder: declarer, partner: declarer },
    contract: {
      level: 7,
      denomination: "misere",
      declarer,
      side: "NS",
      multiplier: 1,
      doubledBy: null,
      redoubledBy: null,
      allPass: false,
    },
    phase: "bolshevik-bidder-distribute3",
    exchange: {
      ...rs.exchange,
      bolshevikGivenTo: [],
      bolshevikPasses: 0,
      bolshevikDoubler: null,
      bolshevikAuctionIndex: 0,
      bolshevikBidders: [],
      bolshevikChoiceIndex: 0,
    },
  };
  withUiEvents(nextState, events, declarer);
  return { valid: true, engineEvents: events };
}

function annulBolshevikDeal(
  state: ValidationState,
  rs: SkruuviRulesState,
  events: EngineEvent[]
): ValidationResult {
  const nextDealer = nextSeat(rs.dealer);
  const nextState: SkruuviRulesState = {
    ...rs,
    hasDealt: false,
    phase: "setup",
    dealer: nextDealer,
    mode: null,
    result: phrase("Everyone passed, so the Bolshevik deal is cancelled."),
    auction: {
      history: [],
      highestBid: null,
      consecutivePasses: 0,
      totalCalls: 0,
      firstBidLevel: null,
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
      bolshevikGivenTo: [],
      bolshevikPasses: 0,
      bolshevikDoubler: null,
      bolshevikAuctionIndex: 0,
      bolshevikBidders: [],
      bolshevikChoiceIndex: 0,
      partnerSignalSuit: { N: null, E: null, S: null, W: null },
      kittyBidderPacket: [],
      kotkaOutPacket: [],
      kotkaBackPacket: [],
    },
    allPassDoublingPasses: 0,
    penalties: buildEmptyPenaltyMap(),
    lastDealDelta: { N: 0, E: 0, S: 0, W: 0 },
    recap: [
      ...rs.recap.slice(-4),
      phrase("Everyone passed, so the Bolshevik deal is cancelled."),
    ],
  };
  events.push({
    type: "announce",
    text: phrase(
      "Everyone passed, so the Bolshevik deal is cancelled. The deal passes on."
    ),
    anchor: { type: "screen" },
  });
  withUiEvents(nextState, events, nextDealer);
  return { valid: true, engineEvents: events };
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
    startPlayPhase(state, rs, events, rs.readyLeader ?? nextSeat(rs.dealer));
    return { valid: true, engineEvents: events };
  }
  if (rs.phase === "ready-bolshevik") {
    const declarer = rs.contract?.declarer;
    if (!declarer) {
      return {
        valid: false,
        reason: phrase("Nobody has declared Bolshevik yet."),
        engineEvents: [],
      };
    }
    const [firstDefender] = bolshevikDefenderOrder(declarer);
    withUiEvents(
      { ...rest, phase: "bolshevik-doubling" },
      events,
      firstDefender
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
      return buildDealStart(state, rs, "kitty");
    }
    if (intent.action === "start-bolshevik-set") {
      if (rs.bolshevik.active || rs.bolshevikSetPlayed) {
        return {
          valid: false,
          reason: phrase("A match has only one Bolshevik set."),
          engineEvents: [],
        };
      }
      const nextRulesState: SkruuviRulesState = {
        ...rs,
        bolshevik: buildEmptyBolshevikSet(),
        bolshevikSetPlayed: true,
      };
      nextRulesState.bolshevik.active = true;
      return buildDealStart(state, nextRulesState, "bolshevik");
    }
    if (intent.action === "start-bolshevik-deal" && rs.bolshevik.active) {
      if (!bolshevikSessionCanContinue(rs)) {
        return {
          valid: false,
          reason: phrase("The Bolshevik deals are all played."),
          engineEvents: [],
        };
      }
      return buildDealStart(state, rs, "bolshevik");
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
    const nextWithCards = nextSeatWithCards(state, actor, trickPlayers);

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

    if (rs.phase === "bolshevik-auction") {
      const order = bolshevikAuctionOrder(rs);
      if (order.length === 0) {
        return {
          valid: false,
          reason: phrase("Nobody is left who can declare Bolshevik."),
          engineEvents: [],
        };
      }
      const actorIndex = rs.exchange.bolshevikAuctionIndex;
      const expectedActor = order[actorIndex];
      if (expectedActor !== actor) {
        return {
          valid: false,
          reason: phrase("It's not your turn to answer yet."),
          engineEvents: [],
        };
      }

      const nextState: SkruuviRulesState = {
        ...rs,
        auction: { ...rs.auction },
        exchange: { ...rs.exchange },
      };

      if (intent.action !== "pass" && intent.action !== "bolshevik") {
        return {
          valid: false,
          reason: phrase("Choose Pass or Bolshevik."),
          engineEvents: [],
        };
      }

      if (intent.action === "pass") {
        const forcedOnLast =
          isForcedBolshevikDeal(rs) &&
          actorIndex === order.length - 1 &&
          rs.exchange.bolshevikBidders.length === 0;
        if (forcedOnLast) {
          return {
            valid: false,
            reason: phrase(
              "This Bolshevik deal is forced: you are the last one who can declare, so declare Bolshevik."
            ),
            engineEvents: [],
          };
        }
      }

      nextState.auction.history = [
        ...nextState.auction.history,
        { player: actor, call: intent.action },
      ];
      if (intent.action === "bolshevik") {
        nextState.exchange.bolshevikBidders = [
          ...nextState.exchange.bolshevikBidders,
          actor,
        ];
      } else {
        nextState.exchange.bolshevikPasses += 1;
      }
      nextState.exchange.bolshevikAuctionIndex += 1;

      const done = nextState.exchange.bolshevikAuctionIndex >= order.length;
      if (!done) {
        const nextActor = order[nextState.exchange.bolshevikAuctionIndex];
        withUiEvents(nextState, events, nextActor);
        return { valid: true, engineEvents: events };
      }

      const bidders = nextState.exchange.bolshevikBidders;
      if (bidders.length === 0) {
        return annulBolshevikDeal(state, nextState, events);
      }

      if (bidders.length === 1) {
        return enterBolshevikBid(
          state,
          nextState,
          events,
          bidders[0],
          phrase("{player} declares Bolshevik.", {
            player: seatRef(bidders[0]),
          })
        );
      }

      const choiceState: SkruuviRulesState = {
        ...nextState,
        phase: "bolshevik-bidder-choice",
        exchange: {
          ...nextState.exchange,
          bolshevikChoiceIndex: 0,
        },
      };
      events.push({
        type: "announce",
        text: phrase(
          "Several players declared Bolshevik ({players}). {player} chooses first.",
          { players: listOf(bidders.map(seatRef)), player: seatRef(bidders[0]) }
        ),
        anchor: { type: "screen" },
      });
      withUiEvents(choiceState, events, bidders[0]);
      return { valid: true, engineEvents: events };
    }

    if (rs.phase === "bolshevik-bidder-choice") {
      const bidders = rs.exchange.bolshevikBidders;
      const choiceIndex = rs.exchange.bolshevikChoiceIndex;
      const expected = bidders[choiceIndex];
      if (!expected || expected !== actor) {
        return {
          valid: false,
          reason: phrase("It's not your turn to choose yet."),
          engineEvents: [],
        };
      }
      if (intent.action !== "pass" && intent.action !== "bolshevik") {
        return {
          valid: false,
          reason: phrase("Choose Pass to drop out, or Bolshevik to declare."),
          engineEvents: [],
        };
      }

      if (intent.action === "bolshevik") {
        return enterBolshevikBid(
          state,
          rs,
          events,
          actor,
          phrase("{player} keeps the Bolshevik declaration.", {
            player: seatRef(actor),
          })
        );
      }

      const remaining = bidders.filter((seat) => seat !== actor);
      if (remaining.length === 0) {
        return {
          valid: false,
          reason: phrase(
            "Someone has to stay in for Bolshevik, so you can't drop out now."
          ),
          engineEvents: [],
        };
      }
      if (remaining.length === 1) {
        return enterBolshevikBid(
          state,
          {
            ...rs,
            exchange: {
              ...rs.exchange,
              bolshevikBidders: remaining,
              bolshevikChoiceIndex: 0,
            },
          },
          events,
          remaining[0],
          phrase("{player} drops out. {other} plays the Bolshevik.", {
            player: seatRef(actor),
            other: seatRef(remaining[0]),
          })
        );
      }
      const nextState: SkruuviRulesState = {
        ...rs,
        exchange: {
          ...rs.exchange,
          bolshevikBidders: remaining,
          bolshevikChoiceIndex: 0,
        },
      };
      events.push({
        type: "announce",
        text: phrase("{player} drops out of the Bolshevik.", {
          player: seatRef(actor),
        }),
        anchor: { type: "screen" },
      });
      withUiEvents(nextState, events, remaining[0]);
      return { valid: true, engineEvents: events };
    }

    if (rs.phase === "bolshevik-contract-choice") {
      if (!rs.contract?.declarer) {
        return {
          valid: false,
          reason: phrase("Nobody has declared Bolshevik yet."),
          engineEvents: [],
        };
      }

      const nextContract: Contract = {
        ...rs.contract,
        level: 7,
      };

      if (intent.action === "pass") {
        nextContract.denomination = "misere";
      } else {
        const parsed = parseBidAction(intent.action);
        if (!parsed || parsed.level !== 7 || parsed.denomination === "misere") {
          return {
            valid: false,
            reason: phrase("Choose 7 Misère, or a suit or Grand at level 7."),
            engineEvents: [],
          };
        }
        nextContract.denomination = parsed.denomination;
      }

      const nextState: SkruuviRulesState = {
        ...rs,
        contract: nextContract,
        phase: "ready-bolshevik",
        ready: emptyReady(SEATS),
        exchange: {
          ...rs.exchange,
          bolshevikPasses: 0,
          bolshevikDoubler: null,
          bolshevikAuctionIndex: 0,
          bolshevikBidders: [],
          bolshevikChoiceIndex: 0,
        },
      };
      events.push({
        type: "announce",
        text: phrase("Bolshevik contract: {level} {denomination}.", {
          level: 7,
          denomination: denominationLabel(nextContract.denomination),
        }),
        anchor: { type: "screen" },
      });
      withUiEvents(nextState, events, rs.contract.declarer);
      return { valid: true, engineEvents: events };
    }

    if (rs.phase === "bolshevik-doubling") {
      if (!rs.contract?.declarer) {
        return {
          valid: false,
          reason: phrase("Nobody has declared Bolshevik yet."),
          engineEvents: [],
        };
      }
      const defenders = bolshevikDefenderOrder(rs.contract.declarer);

      if (intent.action === "double") {
        const doubled: SkruuviRulesState = {
          ...rs,
          phase: "bolshevik-redouble",
          contract: {
            ...rs.contract,
            multiplier: 2,
            doubledBy: actor,
          },
          exchange: { ...rs.exchange, bolshevikDoubler: actor },
        };
        events.push({
          type: "announce",
          text: phrase("{player} doubles the Bolshevik.", {
            player: seatRef(actor),
          }),
          anchor: { type: "screen" },
        });
        withUiEvents(doubled, events, rs.contract.declarer);
        return { valid: true, engineEvents: events };
      }

      if (intent.action !== "pass") {
        return {
          valid: false,
          reason: phrase("Choose Pass or Double."),
          engineEvents: [],
        };
      }

      const passes = rs.exchange.bolshevikPasses + 1;
      if (passes >= 3) {
        enterPlayPhase(state, rs, events, defenders[0]);
        return { valid: true, engineEvents: events };
      }
      const nextState: SkruuviRulesState = {
        ...rs,
        exchange: { ...rs.exchange, bolshevikPasses: passes },
      };
      withUiEvents(nextState, events, defenders[passes]);
      return { valid: true, engineEvents: events };
    }

    if (rs.phase === "bolshevik-redouble") {
      if (!rs.contract?.declarer) {
        return {
          valid: false,
          reason: phrase("Nobody has declared Bolshevik yet."),
          engineEvents: [],
        };
      }
      const [openingLeader] = bolshevikDefenderOrder(rs.contract.declarer);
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
          text: phrase("{player} redoubles the Bolshevik.", {
            player: seatRef(actor),
          }),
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
      enterPlayPhase(state, rs, events, openingLeader);
      return { valid: true, engineEvents: events };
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
            let seat = nextSeat(afterAllPass.dealer);
            for (let i = 0; i < 4; i++) {
              order.push(seat);
              seat = nextSeat(seat);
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

          const afterAuction: SkruuviRulesState = {
            ...nextRulesState,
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

        const nextPlayer = nextSeat(actor);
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
      if (nextRulesState.auction.firstBidLevel === null) {
        nextRulesState.auction.firstBidLevel = bid.level;
      }

      const nextPlayer = nextSeat(actor);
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
            (afterBidding.auction.firstBidLevel ?? 7) < 6;

          if (defenderExchangeAllowed) {
            const [leftDef] = defendersClockwiseFrom(
              declarer,
              partnerOfForDeal(nextRulesState.dealNumber, declarer)
            );
            const afterExchange = {
              ...afterBidding,
              phase: "defender-exchange-out" as SkruuviPhase,
            };
            withUiEvents(afterExchange, events, leftDef);
            return { valid: true, engineEvents: events };
          }

          const [firstDefender] = defendersClockwiseFrom(
            declarer,
            partnerOfForDeal(nextRulesState.dealNumber, declarer)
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
        declarer,
        partner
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
        const redoubler1 = nextMainClockwiseFrom(actor, bidder, partner);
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
      const [openingLeader] = defendersClockwiseFrom(declarer, partner);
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
        const nextRedoubler = nextMainClockwiseFrom(actor, bidder, partner);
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
        withUiEvents(doubled, events, nextSeat(actor));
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
        enterPlayPhase(state, rs, events, nextSeat(rs.dealer));
        return { valid: true, engineEvents: events };
      }
      const nextState: SkruuviRulesState = {
        ...rs,
        allPassDoublingPasses: nextPasses,
      };
      withUiEvents(nextState, events, nextSeat(actor));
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
        enterPlayPhase(state, redoubled, events, nextSeat(rs.dealer));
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
        withUiEvents(nextState, events, prevSeat(rs.contract.doubledBy));
        return { valid: true, engineEvents: events };
      }

      enterPlayPhase(state, rs, events, nextSeat(rs.dealer));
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

  let postMovePenalty: InfractionPenalty | null = null;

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

    if (
      rs.mode !== "bolshevik" &&
      rs.round.trickNumber === 1 &&
      currentTrick.length === 0 &&
      rs.contract?.doubledBy &&
      partnerOfForDeal(rs.dealNumber, actor) === rs.contract.doubledBy
    ) {
      const requiredSuit = rs.exchange.partnerSignalSuit[actor];
      if (requiredSuit && card.suit !== requiredSuit) {
        postMovePenalty = {
          seat: actor,
          points: 5,
          text: phrase(
            "{player} should have led {suit}, the suit their doubling partner signalled.",
            { player: seatRef(actor), suit: getSuitSymbol(requiredSuit) }
          ),
        };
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
    const packet = [...rs.exchange.kittyBidderPacket, card.id];
    let nextState: SkruuviRulesState = {
      ...rs,
      exchange: {
        ...rs.exchange,
        bidderPassedCount: count,
        kittyBidderPacket: packet,
      },
    };
    if (count >= 4 && !isPacketConventionCompliant(state, packet)) {
      nextState = withInfractionPenalty(
        nextState,
        {
          seat: actor,
          points: 5,
          text: phrase(
            "{player} passed the 4 kitty cards out of the agreed order.",
            { player: seatRef(actor) }
          ),
        },
        events
      );
    }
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
    const packet = [...rs.exchange.kotkaOutPacket, card.id];
    let nextState: SkruuviRulesState = {
      ...rs,
      exchange: {
        ...rs.exchange,
        kotkaOutCount: count,
        kotkaOutPacket: packet,
      },
    };
    if (count >= 4 && !isPacketConventionCompliant(state, packet)) {
      nextState = withInfractionPenalty(
        nextState,
        {
          seat: actor,
          points: 5,
          text: phrase("{player} passed the 4 cards out of the agreed order.", {
            player: seatRef(actor),
          }),
        },
        events
      );
    }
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
    const packet = [...rs.exchange.kotkaBackPacket, card.id];
    let nextState: SkruuviRulesState = {
      ...rs,
      exchange: {
        ...rs.exchange,
        kotkaBackCount: count,
        kotkaBackPacket: packet,
      },
    };
    if (count >= 4 && !isPacketConventionCompliant(state, packet)) {
      nextState = withInfractionPenalty(
        nextState,
        {
          seat: actor,
          points: 5,
          text: phrase(
            "{player} passed the 4 cards back out of the agreed order.",
            { player: seatRef(actor) }
          ),
        },
        events
      );
    }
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
      exchange: {
        ...rs.exchange,
        partnerSignalSuit: {
          ...rs.exchange.partnerSignalSuit,
          [targetSeat]: card.suit,
        },
      },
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
      exchange: {
        ...rs.exchange,
        partnerSignalSuit: {
          ...rs.exchange.partnerSignalSuit,
          [targetSeat]: card.suit,
        },
      },
    };
    const declarer = rs.contract!.declarer!;
    const partner = partnerOfForDeal(rs.dealNumber, declarer);
    const [firstDefender] = defendersClockwiseFrom(declarer, partner);
    withUiEvents(nextState, events, firstDefender);
    return { valid: true, engineEvents: events };
  }

  if (rs.phase === "bolshevik-bidder-distribute3") {
    const targetSeat = asSeat(intent.toPileId.replace(/-hand$/, ""));
    const givenTo = [...rs.exchange.bolshevikGivenTo];

    if (targetSeat) {
      if (givenTo.includes(targetSeat)) {
        return {
          valid: false,
          reason: phrase(
            "You have already given that player a card. Give this one to someone else."
          ),
          engineEvents: [],
        };
      }
      givenTo.push(targetSeat);
    }

    const nextState: SkruuviRulesState = {
      ...rs,
      exchange: {
        ...rs.exchange,
        bolshevikGivenTo: givenTo,
      },
    };
    const done = givenTo.length >= 3;
    if (done) {
      nextState.phase = "bolshevik-contract-choice";
      withUiEvents(nextState, events, rs.contract!.declarer);
      return { valid: true, engineEvents: events };
    }
    withUiEvents(nextState, events, actor);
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
        partnerSignalSuit: {
          ...rs.exchange.partnerSignalSuit,
          [step.target]: card.suit,
        },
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
          trickCards.map((entry) => entry.player),
          SEATS.length
        )
      );
      let nextState: SkruuviRulesState = {
        ...rs,
        round: { ...rs.round, currentTrick: trickCards },
      };
      nextState = withInfractionPenalty(nextState, postMovePenalty, events);
      withUiEvents(nextState, events, nextSeat(actor));
      return { valid: true, engineEvents: events };
    }

    const winner = determineTrickWinner(trickCards, rs.contract);
    let afterTrick = applyRoundTrickProgress(rs, trickCards, winner);
    afterTrick = withInfractionPenalty(afterTrick, postMovePenalty, events);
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
    const setupActions = [
      "start-game",
      "start-bolshevik-set",
      "start-bolshevik-deal",
    ];
    for (const action of setupActions) {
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
    "bolshevik-auction",
    "bolshevik-bidder-choice",
    "bolshevik-contract-choice",
    "bolshevik-doubling",
    "bolshevik-redouble",
    "ready-auction",
    "ready-kitty",
    "ready-bolshevik",
    "ready-contract",
  ]);

  if (actionPhases.has(rs.phase)) {
    const possibleActions = [
      "pass",
      "double",
      "redouble",
      "bolshevik",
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
  if (call === "bolshevik") return phrase("Bolshevik");
  return call.charAt(0).toUpperCase() + call.slice(1);
}

/**
 * A Bolshevik set's result is kept with the seats spelled into its key,
 * which saved games fix; the log shows it naming each seat.
 */
function namingSeats(text: Text): Text {
  if (
    !isPhrase(text) ||
    text.key !== "Bolshevik set scored: N {n}, E {e}, S {s}, W {w}."
  ) {
    return text;
  }
  const params = text.params ?? {};
  return phrase("Bolshevik set scored: {scores}.", {
    scores: listOf(
      SEATS.map((seat) =>
        seatScore(seat, String(params[seat.toLowerCase()] ?? ""))
      )
    ),
  });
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
  // A Bolshevik declarer's tricks are counted as NS.
  const mainIsNS = rs.mode === "bolshevik" || contract.side === "NS";
  const mainShare = mainIsNS ? par : 1 - par;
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
    const bolshevik = rs.mode === "bolshevik";
    // The match score plus the deal as finishRound would score it; a
    // Bolshevik set counts a third of its raw scores.
    const deltas =
      rs.phase === "play" ? computeSeatDeltas(withParTricks(rs)).deltas : null;
    const worth = (s: Seat) => {
      let total = (rs.scores[s] ?? 0) - (rs.penalties[s] ?? 0);
      if (bolshevik) {
        total += ((rs.bolshevik.rawScores[s] ?? 0) + (deltas?.[s] ?? 0)) / 3;
      } else {
        total += deltas?.[s] ?? 0;
      }
      return total;
    };
    // Partners score alike within a deal, so measure against the other
    // side: the defenders stand together against a Bolshevik declarer.
    const declarer = bolshevik ? rs.contract?.declarer : null;
    const sideOf = (s: Seat): string =>
      bolshevik
        ? declarer
          ? String(s === declarer)
          : s
        : sideOfForDeal(rs.dealNumber, s);
    const best = Math.max(
      ...SEATS.filter((s) => sideOf(s) !== sideOf(seat)).map(worth)
    );
    return standingFromLead(worth(seat) - best, 40);
  },

  formatGameLog(_initialState, _events, genericEntries): GameLogEntry[] {
    return genericEntries.map((entry) => ({
      ...entry,
      message: namingSeats(entry.message),
    }));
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
    if (rs.phase === "ready-bolshevik")
      return phrase(
        "{player} declares Bolshevik: {level} {denomination}. Then press Ready",
        {
          player: rs.contract?.declarer ? seatRef(rs.contract?.declarer) : "",
          level: 7,
          denomination: denominationLabel(
            rs.contract?.denomination ?? "misere"
          ),
        }
      );
    if (rs.phase === "ready-contract")
      return phrase(
        "{contract} {player} leads. Look it over, then press Ready",
        { contract, player: rs.readyLeader ? seatRef(rs.readyLeader) : "" }
      );
    return null;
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

/**
 * Canonical Rubber Bridge rules (deterministic TypeScript implementation).
 *
 * Implements full rubber scoring, bidding (with redouble), and trick-play.
 */
import type { GameRuleModule, GamePlugin } from "../interface.js";
import type { ValidationState } from "../../validation-state.js";
import type {
  ActionCell,
  ActionGrid,
  ClientIntent,
  GameEvent,
  GameLogEntry,
  GameState,
  PersistedExecutedIntent,
  Scoreboard,
} from "../../../../shared/schemas.js";
import type {
  EngineEvent,
  ValidationResult,
} from "../../../../shared/validation.js";
import { getSuitSymbol } from "../../util/card-notation.js";
import {
  gatherAllCards,
  shuffleAllCards,
  distributeRoundRobin,
} from "../util/dealing.js";
import { trickCaption } from "../util/tricks.js";
import { collectTrick, plainTrickWinner } from "../util/tricks.js";
import { counted, seatNotes } from "../util/seat-status.js";
import {
  READY_ACTION,
  emptyReady,
  readyInBar,
  pressReady,
} from "../util/ready.js";
import { applyEvent } from "../../event-application.js";
import { standingFromLead } from "../util/standing.js";
import {
  isPhrase,
  phrase,
  seatRef,
  withSeatRefs,
  type Text,
} from "../../../../shared/phrase.js";

type BridgePhase = "bidding" | "contract" | "play";
type Denomination = "clubs" | "diamonds" | "hearts" | "spades" | "no-trump";
type Partnership = "NS" | "EW";
type BridgeSeat = "N" | "E" | "S" | "W";

interface BridgeBid {
  level: number;
  denomination: Denomination;
  bidder: string;
  doubled?: boolean;
  redoubled?: boolean;
}

interface BridgeRulesState {
  hasDealt?: boolean;
  dealNumber: number;
  dealerSeat: BridgeSeat;
  phase: BridgePhase;
  bidding: {
    history: Array<{ player: string; call: string }>;
    highestBid: BridgeBid | null;
    passesInRow: number;
  };
  contract: {
    level: number;
    trumpSuit: Denomination;
    declarer: string;
    declarerSide: Partnership;
    targetTricks: number;
    doubled: boolean;
    redoubled: boolean;
    // From the hands as dealt; scored after play for the holder's side.
    honours?: Honours | null;
  } | null;
  play: {
    dummySeat: string;
    turnSeat: string;
    dummyRevealed: boolean;
  } | null;
  // Seats that have looked over the auction's result; play waits for all four.
  ready?: Record<string, boolean>;
  currentTrick: {
    cards: Array<{
      cardId: number;
      player: string;
      suit: string;
      rank: string;
    }>;
    leadSuit: string | null;
  };
  currentTrickNumber: number;
  trickLeader?: string;
  tricksNS: number;
  tricksEW: number;
  // Rubber Bridge Persistence. belowNS/belowEW count towards the current
  // game only; belowTotal* keep every below-the-line point for the totals.
  aboveNS: number;
  belowNS: number;
  aboveEW: number;
  belowEW: number;
  belowTotalNS: number;
  belowTotalEW: number;
  gamesNS: number;
  gamesEW: number;
  rubberFinished: boolean;
  result: Text | null;
  // Turn-by-turn summaries; the game log shows them
  recap: Text[];
}

interface Honours {
  seat: string;
  points: number;
}

/** "1 trick", "3 tricks"; null for zero. */
const tricks = (count: number) =>
  counted(count, phrase("{n} trick"), phrase("{n} tricks"));

const BID_LEVELS = [1, 2, 3, 4, 5, 6, 7] as const;
const BID_DENOMS: Denomination[] = [
  "clubs",
  "diamonds",
  "hearts",
  "spades",
  "no-trump",
];
const NEXT_PLAYER: Record<BridgeSeat, BridgeSeat> = {
  N: "E",
  E: "S",
  S: "W",
  W: "N",
};
const SEATS: BridgeSeat[] = ["N", "E", "S", "W"];
const RANK_ORDER = [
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
] as const;

function partnership(playerId?: string | null): Partnership | null {
  if (!playerId) return null;
  return playerId === "N" || playerId === "S"
    ? "NS"
    : playerId === "E" || playerId === "W"
      ? "EW"
      : null;
}

function partnerSeat(playerId: string): string | null {
  if (playerId === "N") return "S";
  if (playerId === "S") return "N";
  if (playerId === "E") return "W";
  if (playerId === "W") return "E";
  return null;
}

function toBridgeSeat(seat: string | null): BridgeSeat | null {
  if (seat === "N" || seat === "E" || seat === "S" || seat === "W") {
    return seat;
  }
  return null;
}

function decisionMakerForSeat(
  seatToPlay: string,
  declarer: string,
  dummySeat: string
): string {
  return seatToPlay === dummySeat ? declarer : seatToPlay;
}

function formatBid(level: number, denom: Denomination): string {
  const symbol = denom === "no-trump" ? "NT" : getSuitSymbol(denom);
  return `${level}${symbol}`;
}

function parseBid(
  call: string
): { level: number; denomination: Denomination } | null {
  const m = call.match(/^([1-7])\s*(♣️|♦️|♥️|♠️|NT|nt|C|D|H|S|N)$/i);
  if (!m) return null;
  const level = Number(m[1]);
  const suitStr = m[2].toUpperCase();

  let denom: Denomination;
  if (suitStr.includes("♣") || suitStr === "C") denom = "clubs";
  else if (suitStr.includes("♦") || suitStr === "D") denom = "diamonds";
  else if (suitStr.includes("♥") || suitStr === "H") denom = "hearts";
  else if (suitStr.includes("♠") || suitStr === "S") denom = "spades";
  else denom = "no-trump";

  return { level, denomination: denom };
}

function formatContractSummary(
  contract: BridgeRulesState["contract"] | null
): Text {
  if (!contract) return phrase("Bidding ended.");
  const params = {
    contract: formatBid(contract.level, contract.trumpSuit),
    player: contract.declarer,
  };
  if (contract.redoubled) {
    return phrase(
      "Bidding ended: {contract} redoubled, declarer {player}.",
      params
    );
  }
  if (contract.doubled) {
    return phrase(
      "Bidding ended: {contract} doubled, declarer {player}.",
      params
    );
  }
  return phrase("Bidding ended: {contract}, declarer {player}.", params);
}

function formatTrickSummary(
  trickNumber: number,
  trickCards: Array<{ player: string; rank: string; suit: string }>,
  winner: string
): Text {
  const plays = trickCards
    .map((card) => `${card.player} ${formatCardForLog(card)}`)
    .join(", ");
  return phrase("Trick {n}: {plays}; won by {player}.", {
    n: trickNumber,
    plays,
    player: winner,
  });
}

/** "N A♠, E K♠" as a phrase naming each seat. */
function trickPlays(plays: string): Text {
  const named = plays.split(", ").map((play): Text => {
    const [seat, card] = play.split(" ");
    return toBridgeSeat(seat) && card
      ? phrase("{player} {card}", { player: seatRef(seat), card })
      : play;
  });
  return named.reduce((a, b) => phrase("{a}, {b}", { a, b }));
}

/**
 * A recap line as players read it. The stored trick summary glues each play
 * into one string ("N A♠, E K♠"); shown, each play names its seat.
 */
function recapText(text: Text): Text {
  const named = withSeatRefs(
    text,
    SEATS.map((id) => ({ id }))
  );
  if (
    isPhrase(named) &&
    named.key === "Trick {n}: {plays}; won by {player}." &&
    typeof named.params?.plays === "string"
  ) {
    return phrase(named.key, {
      ...named.params,
      plays: trickPlays(named.params.plays),
    });
  }
  return named;
}

function formatBidCallForLog(call: string): Text {
  if (call === "pass") return phrase("Pass");
  if (call === "double") return phrase("Double");
  if (call === "redouble") return phrase("Redouble");
  const parsed = parseBid(call);
  if (!parsed) return call;
  return formatBid(parsed.level, parsed.denomination);
}

function formatContractForLog(
  contract: NonNullable<BridgeRulesState["contract"]>
): Text {
  const doubled = contract.redoubled ? " XX" : contract.doubled ? " X" : "";
  return phrase("Contract: {contract} by {player}.", {
    contract: `${formatBid(contract.level, contract.trumpSuit)}${doubled}`,
    player: seatRef(contract.declarer),
  });
}

function formatCardForLog(
  card: { rank: string; suit: string } | undefined
): Text {
  if (!card) return phrase("a hidden card");
  return `${card.rank}${getSuitSymbol(card.suit)}`;
}

const MIN_VALID_EVENT_TIMESTAMP_MS = Date.UTC(2000, 0, 1);
const MAX_VALID_EVENT_TIMESTAMP_MS = Date.UTC(2100, 0, 1);

function eventTimestampToIso(eventId: number): string | undefined {
  if (!Number.isFinite(eventId)) return undefined;
  const ts = Math.trunc(eventId);
  if (ts < MIN_VALID_EVENT_TIMESTAMP_MS || ts > MAX_VALID_EVENT_TIMESTAMP_MS) {
    return undefined;
  }
  return new Date(ts).toISOString();
}

function getNewRecapLinesForLog(
  previous: BridgeRulesState,
  next: BridgeRulesState
): Text[] {
  const prevRecap = Array.isArray(previous.recap) ? previous.recap : [];
  const nextRecap = Array.isArray(next.recap) ? next.recap : [];
  if (nextRecap.length <= prevRecap.length) return [];
  const isPrefix = prevRecap.every(
    (line, idx) => JSON.stringify(nextRecap[idx]) === JSON.stringify(line)
  );
  if (!isPrefix) {
    return nextRecap[nextRecap.length - 1]
      ? [nextRecap[nextRecap.length - 1]]
      : [];
  }
  return nextRecap.slice(prevRecap.length);
}

function formatBridgeGameLog(
  initialState: GameState,
  events: GameEvent[],
  importedEventCount: number
): GameLogEntry[] {
  const entries: GameLogEntry[] = [];
  const pushEntry = (entry: Omit<GameLogEntry, "index">) => {
    entries.push({
      ...entry,
      index: entries.length,
    });
  };

  let state = initialState;
  let currentPlayer = initialState.currentPlayer;
  let turnNumber = currentPlayer ? 1 : 0;
  let previousRulesState = getBridgeRulesState(initialState.rulesState);
  const setupTimestamp =
    events.length > 0 ? eventTimestampToIso(events[0].id) : undefined;
  const setupImported = importedEventCount > 0;

  pushEntry({
    turnNumber: 0,
    kind: "setup",
    message: phrase("Game started: {game}.", { game: phrase("Bridge") }),
    timestamp: setupTimestamp,
    imported: setupImported,
  });

  for (const [eventIndex, event] of events.entries()) {
    const eventTimestamp = eventTimestampToIso(event.id);
    const isImported = eventIndex < importedEventCount;
    switch (event.type) {
      case "move-cards": {
        if (event.toPileId === "trick" && event.cardIds.length === 1) {
          const actor = event.playerId ?? currentPlayer ?? "Unknown";
          const cardId = event.cardIds[0];
          const card = state.cards[cardId];
          pushEntry({
            turnNumber,
            kind: "move",
            message: phrase("Play {player}: {card}.", {
              player: seatRef(actor),
              card: formatCardForLog(card),
            }),
            actorId: actor,
            eventType: event.type,
            timestamp: eventTimestamp,
            imported: isImported,
          });
        }
        break;
      }
      case "set-rules-state": {
        const nextRulesState = getBridgeRulesState(event.rulesState);

        if (nextRulesState.dealNumber !== previousRulesState.dealNumber) {
          pushEntry({
            turnNumber,
            kind: "round",
            message: phrase("Deal {n} (dealer {player}).", {
              n: nextRulesState.dealNumber,
              player: seatRef(nextRulesState.dealerSeat),
            }),
            actorId: event.playerId,
            eventType: event.type,
            timestamp: eventTimestamp,
            imported: isImported,
          });
        }

        const prevHistory = previousRulesState.bidding.history;
        const nextHistory = nextRulesState.bidding.history;
        if (nextHistory.length > prevHistory.length) {
          const isPrefix = prevHistory.every(
            (entry, idx) =>
              nextHistory[idx]?.player === entry.player &&
              nextHistory[idx]?.call === entry.call
          );
          const startIdx = isPrefix
            ? prevHistory.length
            : nextHistory.length - 1;
          for (const bid of nextHistory.slice(Math.max(0, startIdx))) {
            pushEntry({
              turnNumber,
              kind: "move",
              message: phrase("Bid {player}: {call}.", {
                player: seatRef(bid.player),
                call: formatBidCallForLog(bid.call),
              }),
              actorId: bid.player,
              eventType: event.type,
              timestamp: eventTimestamp,
              imported: isImported,
            });
          }
        }

        if (!previousRulesState.contract && nextRulesState.contract) {
          pushEntry({
            turnNumber,
            kind: "round",
            message: formatContractForLog(nextRulesState.contract),
            actorId: nextRulesState.contract.declarer,
            eventType: event.type,
            timestamp: eventTimestamp,
            imported: isImported,
          });
        }

        const recapLines = getNewRecapLinesForLog(
          previousRulesState,
          nextRulesState
        );
        for (const line of recapLines) {
          pushEntry({
            turnNumber,
            kind: "recap",
            message: recapText(line),
            actorId: event.playerId,
            eventType: event.type,
            timestamp: eventTimestamp,
            imported: isImported,
          });
        }

        previousRulesState = nextRulesState;
        break;
      }
      case "announce":
        pushEntry({
          turnNumber,
          kind: "announce",
          message: event.text,
          actorId: event.playerId,
          eventType: event.type,
          timestamp: eventTimestamp,
          imported: isImported,
        });
        break;
      case "set-current-player": {
        if (event.player !== currentPlayer) {
          currentPlayer = event.player;
          if (currentPlayer) {
            turnNumber = turnNumber === 0 ? 1 : turnNumber + 1;
            pushEntry({
              turnNumber,
              kind: "turn",
              message: phrase("Turn: {player}.", {
                player: seatRef(currentPlayer),
              }),
              actorId: currentPlayer,
              eventType: event.type,
              timestamp: eventTimestamp,
              imported: isImported,
            });
          }
        }
        break;
      }
      case "set-winner": {
        if (event.winner) {
          pushEntry({
            turnNumber,
            kind: "winner",
            message: phrase("Winner: {player}.", {
              player: event.winner,
            }),
            actorId: event.winner,
            eventType: event.type,
            timestamp: eventTimestamp,
            imported: isImported,
          });
        }
        break;
      }
      default:
        break;
    }

    state = applyEvent(state, event);
  }

  return entries;
}

function isHigherBid(
  next: { level: number; denom: Denomination },
  current: BridgeBid | null
): boolean {
  if (!current) return true;
  if (next.level !== current.level) {
    return next.level > current.level;
  }
  return (
    BID_DENOMS.indexOf(next.denom) > BID_DENOMS.indexOf(current.denomination)
  );
}

function getBridgeRulesState(raw: unknown): BridgeRulesState {
  const base: BridgeRulesState = {
    hasDealt: false,
    dealNumber: 0,
    dealerSeat: "N",
    phase: "bidding",
    bidding: { history: [], highestBid: null, passesInRow: 0 },
    contract: null,
    play: null,
    currentTrick: { cards: [], leadSuit: null },
    currentTrickNumber: 1,
    tricksNS: 0,
    tricksEW: 0,
    aboveNS: 0,
    belowNS: 0,
    aboveEW: 0,
    belowEW: 0,
    belowTotalNS: 0,
    belowTotalEW: 0,
    gamesNS: 0,
    gamesEW: 0,
    rubberFinished: false,
    result: null,
    recap: [],
  };

  if (!raw || typeof raw !== "object") return base;
  const obj = raw as Partial<BridgeRulesState>;
  return {
    ...base,
    ...obj,
    recap: obj.recap ?? base.recap,
    bidding: { ...base.bidding, ...(obj.bidding ?? {}) },
    currentTrick: { ...base.currentTrick, ...(obj.currentTrick ?? {}) },
  };
}

function deriveActions(
  rulesState: BridgeRulesState,
  currentPlayer: string | null
): ActionGrid {
  if (!currentPlayer || rulesState.rubberFinished)
    return { rows: 0, cols: 0, cells: [] };
  if (rulesState.phase === "play") return { rows: 0, cols: 0, cells: [] };

  const cells: ActionCell[] = [];
  let row = 0;
  let col = 0;
  const highest = rulesState.bidding.highestBid;

  for (const level of BID_LEVELS) {
    for (const denom of BID_DENOMS) {
      const label = formatBid(level, denom);
      const suffix = denom === "no-trump" ? "NT" : denom[0].toUpperCase();
      const id = `${level}${suffix}`;
      cells.push({
        id,
        label,
        enabled: isHigherBid({ level, denom }, highest),
        row,
        col,
      });
      col++;
      if (col >= 5) {
        col = 0;
        row++;
      }
    }
  }

  const canDouble =
    !!highest &&
    partnership(highest.bidder) !== partnership(currentPlayer) &&
    !!highest.doubled === false &&
    !!highest.redoubled === false;
  const canRedouble =
    !!highest &&
    partnership(highest.bidder) === partnership(currentPlayer) &&
    !!highest.doubled === true &&
    !!highest.redoubled === false;

  cells.push({
    id: "pass",
    label: phrase("Pass"),
    enabled: true,
    row,
    col: 0,
    colspan: 1,
  });
  cells.push({
    id: "double",
    label: phrase("Double"),
    enabled: canDouble,
    row,
    col: 1,
    colspan: 2,
  });
  cells.push({
    id: "redouble",
    label: phrase("Redouble"),
    enabled: canRedouble,
    row,
    col: 3,
    colspan: 2,
  });

  const grid: ActionGrid = { rows: row + 1, cols: 5, cells, keypad: true };
  return rulesState.phase === "contract" ? readyInBar(grid) : grid;
}

const PHASE_NAMES: Record<BridgePhase, Text> = {
  bidding: phrase("Bidding"),
  contract: phrase("Contract"),
  play: phrase("Playing"),
};

function deriveScoreboards(rulesState: BridgeRulesState): Scoreboard[] {
  const {
    aboveNS,
    belowNS,
    aboveEW,
    belowEW,
    belowTotalNS,
    belowTotalEW,
    gamesNS,
    gamesEW,
    contract,
    phase,
    bidding,
    tricksNS,
    tricksEW,
  } = rulesState;
  const totals = rubberTotals(rulesState);

  const highestBid = bidding.highestBid;
  const highestBidLabel = highestBid
    ? `${formatBid(highestBid.level, highestBid.denomination)}${highestBid.redoubled ? "××" : highestBid.doubled ? "×" : ""} (${highestBid.bidder})`
    : "—";

  const contractLabel = contract
    ? `${contract.level}${formatBid(0, contract.trumpSuit).slice(1)}${contract.redoubled ? "××" : contract.doubled ? "×" : ""} (${contract.declarer})`
    : "—";

  return [
    {
      id: "bridge-main",
      title: phrase("Rubber Bridge – Score Sheet"),
      rows: 9,
      cols: 3,
      cells: [
        { row: 0, col: 0, text: phrase("Category"), role: "header" },
        { row: 0, col: 1, text: phrase("We (NS)"), role: "header" },
        { row: 0, col: 2, text: phrase("They (EW)"), role: "header" },
        {
          row: 1,
          col: 0,
          text: phrase("Above the line (bonuses)"),
          role: "header",
        },
        { row: 1, col: 1, text: String(aboveNS) },
        { row: 1, col: 2, text: String(aboveEW) },
        {
          row: 2,
          col: 0,
          text: phrase("Below the line (contracts)"),
          role: "header",
        },
        { row: 2, col: 1, text: String(belowTotalNS) },
        { row: 2, col: 2, text: String(belowTotalEW) },
        { row: 3, col: 0, text: phrase("Towards this game"), role: "header" },
        { row: 3, col: 1, text: String(belowNS) },
        { row: 3, col: 2, text: String(belowEW) },
        { row: 4, col: 0, text: phrase("Total"), role: "header" },
        { row: 4, col: 1, text: String(totals.NS) },
        { row: 4, col: 2, text: String(totals.EW) },
        { row: 5, col: 0, text: phrase("Games Won"), role: "header" },
        { row: 5, col: 1, text: String(gamesNS) },
        { row: 5, col: 2, text: String(gamesEW) },
        { row: 6, col: 0, text: phrase("This deal"), role: "header" },
        {
          row: 6,
          col: 1,
          text: phrase("Tricks: {n}", { n: tricksNS }),
          align: "center",
        },
        {
          row: 6,
          col: 2,
          text: phrase("Tricks: {n}", { n: tricksEW }),
          align: "center",
        },
        { row: 7, col: 0, text: phrase("Phase / contract"), role: "header" },
        { row: 7, col: 1, text: PHASE_NAMES[phase], align: "center" },
        { row: 7, col: 2, text: contractLabel, align: "center" },
        { row: 8, col: 0, text: phrase("Highest bid"), role: "header" },
        { row: 8, col: 1, text: highestBidLabel, colspan: 2, align: "center" },
      ],
    },
  ];
}

/** Highest trump takes it, else the highest card of the suit led. */
function resolveTrickWinner(
  cards: Array<{ cardId: number; player: string; suit: string; rank: string }>,
  trumpSuit: Denomination | null
): string {
  const winner = plainTrickWinner(
    cards,
    (rank) => RANK_ORDER.indexOf(rank as (typeof RANK_ORDER)[number]),
    trumpSuit === "no-trump" ? null : trumpSuit
  );
  return winner?.player ?? "";
}

const TRUMP_HONOURS = ["A", "K", "Q", "J", "10"];

/**
 * The honours one hand holds, read before any card is played: all five top
 * trumps 150, four of them 100; at no trumps all four aces 150.
 */
export function honoursHeld(
  hands: Record<string, ReadonlyArray<{ suit: string; rank: string }>>,
  denomination: Denomination
): Honours | null {
  for (const [seat, cards] of Object.entries(hands)) {
    if (denomination === "no-trump") {
      if (cards.filter((card) => card.rank === "A").length === 4)
        return { seat, points: 150 };
      continue;
    }
    const held = cards.filter(
      (card) => card.suit === denomination && TRUMP_HONOURS.includes(card.rank)
    ).length;
    if (held >= 4) return { seat, points: held === 5 ? 150 : 100 };
  }
  return null;
}

/** Each side's score: everything above and below the line. */
function rubberTotals(rulesState: BridgeRulesState) {
  return {
    NS: rulesState.aboveNS + rulesState.belowTotalNS,
    EW: rulesState.aboveEW + rulesState.belowTotalEW,
  };
}

export function calculateDealScore(nextState: BridgeRulesState): Text {
  const c = nextState.contract;
  if (!c) return phrase("Everyone passed.");

  const side = c.declarerSide;
  const isVulnerable =
    (side === "NS" ? nextState.gamesNS : nextState.gamesEW) > 0;
  const tricksMade = side === "NS" ? nextState.tricksNS : nextState.tricksEW;
  const diff = tricksMade - c.targetTricks;
  const multiplier = c.redoubled ? 4 : c.doubled ? 2 : 1;

  if (diff >= 0) {
    // Contract Made
    let trickPoints = 0;
    if (c.trumpSuit === "clubs" || c.trumpSuit === "diamonds")
      trickPoints = 20 * c.level;
    else if (c.trumpSuit === "hearts" || c.trumpSuit === "spades")
      trickPoints = 30 * c.level;
    else trickPoints = 40 + 30 * (c.level - 1);

    trickPoints *= multiplier;

    if (side === "NS") {
      nextState.belowNS += trickPoints;
      nextState.belowTotalNS += trickPoints;
    } else {
      nextState.belowEW += trickPoints;
      nextState.belowTotalEW += trickPoints;
    }

    // Overtricks
    if (diff > 0) {
      let overtrickPoints = 0;
      if (c.redoubled) overtrickPoints = diff * (isVulnerable ? 400 : 200);
      else if (c.doubled) overtrickPoints = diff * (isVulnerable ? 200 : 100);
      else {
        if (c.trumpSuit === "clubs" || c.trumpSuit === "diamonds")
          overtrickPoints = diff * 20;
        else overtrickPoints = diff * 30;
      }
      if (side === "NS") nextState.aboveNS += overtrickPoints;
      else nextState.aboveEW += overtrickPoints;
    }

    // Slam bonuses (only if bid and made)
    if (tricksMade >= 12 && c.level === 6) {
      if (side === "NS") nextState.aboveNS += isVulnerable ? 750 : 500;
      else nextState.aboveEW += isVulnerable ? 750 : 500;
    } else if (tricksMade === 13 && c.level === 7) {
      if (side === "NS") nextState.aboveNS += isVulnerable ? 1500 : 1000;
      else nextState.aboveEW += isVulnerable ? 1500 : 1000;
    }

    // Doubled/Redoubled "Insult" bonus
    if (c.redoubled) {
      if (side === "NS") nextState.aboveNS += 100;
      else nextState.aboveEW += 100;
    } else if (c.doubled) {
      if (side === "NS") nextState.aboveNS += 50;
      else nextState.aboveEW += 50;
    }

    // Game check
    if (nextState.belowNS >= 100) {
      nextState.gamesNS++;
      nextState.belowNS = 0;
      nextState.belowEW = 0;
    } else if (nextState.belowEW >= 100) {
      nextState.gamesEW++;
      nextState.belowNS = 0;
      nextState.belowEW = 0;
    }
  } else {
    // Contract Failed (Undertricks)
    const down = Math.abs(diff);
    let penalty = 0;
    if (c.redoubled) {
      if (!isVulnerable) {
        penalty = 200;
        if (down > 1) penalty += Math.min(down - 1, 2) * 400;
        if (down > 3) penalty += (down - 3) * 600;
      } else {
        penalty = 400 + (down - 1) * 600;
      }
    } else if (c.doubled) {
      if (!isVulnerable) {
        penalty = 100;
        if (down > 1) penalty += Math.min(down - 1, 2) * 200;
        if (down > 3) penalty += (down - 3) * 300;
      } else {
        penalty = 200 + (down - 1) * 300;
      }
    } else {
      penalty = down * (isVulnerable ? 100 : 50);
    }
    if (side === "NS") nextState.aboveEW += penalty;
    else nextState.aboveNS += penalty;
  }

  const honours = c.honours ?? null;
  if (honours) {
    if (partnership(honours.seat) === "NS") nextState.aboveNS += honours.points;
    else nextState.aboveEW += honours.points;
  }

  // Rubber completion: the side with two games takes the rubber bonus, and
  // the higher total of both lines wins.
  if (nextState.gamesNS === 2 || nextState.gamesEW === 2) {
    nextState.rubberFinished = true;
    if (nextState.gamesNS === 2) {
      nextState.aboveNS += nextState.gamesEW === 0 ? 700 : 500;
    } else {
      nextState.aboveEW += nextState.gamesNS === 0 ? 700 : 500;
    }
    const { NS: totalNS, EW: totalEW } = rubberTotals(nextState);
    nextState.result =
      totalNS === totalEW
        ? phrase("The rubber ends level at {points} points each.", {
            points: totalNS,
          })
        : phrase("{side} wins by {points} points to {other}.", {
            side: totalNS > totalEW ? "NS" : "EW",
            points: Math.max(totalNS, totalEW),
            other: Math.min(totalNS, totalEW),
          });
  }

  const bid = formatBid(c.level, c.trumpSuit);
  const contract = c.redoubled
    ? phrase("{contract} redoubled", { contract: bid })
    : c.doubled
      ? phrase("{contract} doubled", { contract: bid })
      : bid;
  const tricksOutcome =
    diff === 0
      ? phrase("Contract made.")
      : diff === 1
        ? phrase("Contract made with 1 overtrick.")
        : diff > 1
          ? phrase("Contract made with {n} overtricks.", { n: diff })
          : diff === -1
            ? phrase("Contract failed: 1 trick short.")
            : phrase("Contract failed: {n} tricks short.", { n: -diff });
  const outcome = honours
    ? phrase("{outcome} {player} held honours worth {points}.", {
        outcome: tricksOutcome,
        player: honours.seat,
        points: honours.points,
      })
    : tricksOutcome;
  return phrase(
    "Hand {n}: {player} bid {contract} and took {tricks} of 13 tricks. {outcome}",
    {
      n: nextState.dealNumber,
      player: c.declarer,
      contract,
      tricks: tricksMade,
      outcome,
    }
  );
}

function markNextDealPending(
  rulesState: BridgeRulesState,
  options?: { summary?: Text }
) {
  const nextDealer = NEXT_PLAYER[rulesState.dealerSeat];
  const nextDealNumber = rulesState.dealNumber + 1;

  // Keep the finished table state visible; defer clearing/dealing to start-game.
  const nextRecap = options?.summary
    ? [...rulesState.recap, options.summary]
    : rulesState.recap;

  const nextRulesState: BridgeRulesState = {
    ...rulesState,
    hasDealt: false,
    dealNumber: nextDealNumber,
    dealerSeat: nextDealer,
    bidding: {
      ...rulesState.bidding,
      history: [],
      passesInRow: 0,
    },
    result: null,
    recap: nextRecap,
  };
  return nextRulesState;
}

function handleBidding(
  state: ValidationState,
  intent: ClientIntent,
  rulesState: BridgeRulesState
): ValidationResult {
  if (intent.type !== "action")
    return {
      valid: false,
      reason: phrase("Make your call with the bidding buttons."),
      engineEvents: [],
    };
  const actingPlayer = state.currentPlayer ?? intent.playerId;
  const available = deriveActions(rulesState, actingPlayer);
  const chosen = available.cells.find((c) => c.id === intent.action);
  if (!chosen || !chosen.enabled) {
    const highest = rulesState.bidding.highestBid;
    const isBid = !!chosen && parseBid(chosen.id) !== null;
    return {
      valid: false,
      reason:
        isBid && highest
          ? phrase("Bid higher than {bid}, or pass.", {
              bid: formatBid(highest.level, highest.denomination),
            })
          : phrase("That call isn't possible right now."),
      engineEvents: [],
    };
  }

  const history = [
    ...rulesState.bidding.history,
    { player: intent.playerId, call: intent.action },
  ];
  let highestBid = rulesState.bidding.highestBid;
  let passesInRow = rulesState.bidding.passesInRow;
  let phase = rulesState.phase;
  let contract = rulesState.contract;
  let play = rulesState.play;
  let historyEntry: Text | null = null;
  const actingSeat = toBridgeSeat(intent.playerId);
  let nextPlayer: string | null = actingSeat ? NEXT_PLAYER[actingSeat] : null;

  if (intent.action === "pass") passesInRow++;
  else if (intent.action === "double") {
    highestBid = { ...highestBid!, doubled: true };
    passesInRow = 0;
  } else if (intent.action === "redouble") {
    highestBid = { ...highestBid!, redoubled: true };
    passesInRow = 0;
  } else {
    const p = parseBid(intent.action);
    if (!p)
      return {
        valid: false,
        reason: "The bid format is invalid.",
        engineEvents: [],
      };
    highestBid = {
      level: p.level,
      denomination: p.denomination,
      bidder: intent.playerId,
    };
    passesInRow = 0;
  }

  if (highestBid && passesInRow >= 3) {
    phase = "contract";

    // Declarer is the first person in the partnership to bid the denomination
    const side = partnership(highestBid.bidder);
    const denom = highestBid.denomination;
    let declarer = highestBid.bidder;
    for (const h of history) {
      const p = parseBid(h.call);
      if (p && p.denomination === denom && partnership(h.player) === side) {
        declarer = h.player;
        break;
      }
    }

    contract = {
      level: highestBid.level,
      trumpSuit: highestBid.denomination,
      declarer,
      declarerSide: side ?? "NS",
      targetTricks: highestBid.level + 6,
      doubled: highestBid.doubled ?? false,
      redoubled: highestBid.redoubled ?? false,
      honours: honoursHeld(
        Object.fromEntries(
          SEATS.map((seat) => [seat, state.piles[`${seat}-hand`]?.cards ?? []])
        ),
        highestBid.denomination
      ),
    };
    const dummySeat = partnerSeat(declarer)!;
    const openingLeader = NEXT_PLAYER[toBridgeSeat(declarer)!];
    play = { dummySeat, turnSeat: openingLeader, dummyRevealed: false };
    nextPlayer = openingLeader;
    historyEntry = formatContractSummary(contract);
  } else if (!highestBid && passesInRow >= 4) {
    const endedState: BridgeRulesState = {
      ...rulesState,
      phase,
      bidding: { history, highestBid, passesInRow },
      contract,
      play,
    };
    const passedOut = phrase("Hand {n}: all four players passed.", {
      n: rulesState.dealNumber,
    });
    const rState = markNextDealPending(endedState, { summary: passedOut });
    return {
      valid: true,
      engineEvents: [
        { type: "set-rules-state", rulesState: rState },
        { type: "set-current-player", player: rState.dealerSeat },
      ],
    };
  }

  const nextRulesState: BridgeRulesState = {
    ...rulesState,
    phase,
    bidding: { history, highestBid, passesInRow },
    contract,
    play,
    ...(phase === "contract" ? { ready: emptyReady(SEATS) } : {}),
  };
  if (historyEntry) {
    nextRulesState.recap = [...nextRulesState.recap, historyEntry];
  }
  return {
    valid: true,
    engineEvents: [
      { type: "set-rules-state", rulesState: nextRulesState },
      { type: "set-current-player", player: nextPlayer },
    ],
  };
}

function handleContract(
  state: ValidationState,
  intent: ClientIntent,
  rulesState: BridgeRulesState
): ValidationResult {
  if (intent.type !== "action" || intent.action !== READY_ACTION)
    return {
      valid: false,
      reason: phrase("Bidding has ended. Press Ready to start the play."),
      engineEvents: [],
    };
  const press = pressReady({
    order: SEATS,
    ready: rulesState.ready,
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
  const everyoneReady = press.waitingFor === null;
  const nextRulesState: BridgeRulesState = {
    ...rulesState,
    phase: everyoneReady ? "play" : "contract",
    ready: nextReady,
  };
  const nextPlayer = everyoneReady
    ? rulesState.play!.turnSeat
    : press.waitingFor;
  return {
    valid: true,
    engineEvents: [
      { type: "set-rules-state", rulesState: nextRulesState },
      { type: "set-current-player", player: nextPlayer },
    ],
  };
}

function handlePlay(
  state: ValidationState,
  intent: ClientIntent,
  rulesState: BridgeRulesState
): ValidationResult {
  if (intent.type !== "move")
    return {
      valid: false,
      reason: phrase("Play a card onto the trick."),
      engineEvents: [],
    };
  const play = rulesState.play!;
  const declarer = rulesState.contract!.declarer;
  const sourcePile = state.piles[intent.fromPileId];

  // Engine guarantees cardId is defined for move intents
  const cardId = intent.cardId!;
  // Engine guarantees card exists in source pile
  const movedCard = sourcePile.cards!.find((c) => c.id === cardId)!;
  const leadSuit = rulesState.currentTrick.leadSuit;

  if (intent.toPileId !== "trick") {
    return {
      valid: false,
      reason: phrase("Play your card onto the trick in the middle."),
      engineEvents: [],
    };
  }

  if (intent.fromPileId !== `${play.turnSeat}-hand`) {
    const seat = seatRef(play.turnSeat);
    const isDummy = play.turnSeat === play.dummySeat;
    const reason = isDummy
      ? phrase("Dummy ({seat}) plays now: play a card from dummy's hand.", {
          seat,
        })
      : phrase("Now it's {seat}'s turn to play.", { seat });
    return { valid: false, reason, engineEvents: [] };
  }

  if (
    decisionMakerForSeat(play.turnSeat, declarer, play.dummySeat) !==
    intent.playerId
  ) {
    return {
      valid: false,
      reason: phrase("You can't play for that seat."),
      engineEvents: [],
    };
  }
  if (
    leadSuit &&
    movedCard!.suit !== leadSuit &&
    sourcePile.cards!.some((c) => c.suit === leadSuit)
  ) {
    return {
      valid: false,
      reason: phrase("Follow suit: play a {suit} card.", {
        suit: getSuitSymbol(leadSuit),
      }),
      engineEvents: [],
    };
  }

  const engineEvents: EngineEvent[] = [
    {
      type: "move-cards",
      fromPileId: intent.fromPileId,
      toPileId: "trick",
      cardIds: [intent.cardId!],
    },
  ];
  const trickCards = [
    ...rulesState.currentTrick.cards,
    {
      cardId: intent.cardId!,
      player: play.turnSeat,
      suit: movedCard!.suit,
      rank: movedCard!.rank,
    },
  ];
  const nextState: BridgeRulesState = {
    ...rulesState,
    currentTrick: { cards: trickCards, leadSuit: leadSuit ?? movedCard!.suit },
  };
  engineEvents.push(
    trickCaption(
      state,
      "trick",
      trickCards.map((card) => card.player)
    )
  );

  if (trickCards.length === 1 && !play.dummyRevealed) {
    engineEvents.push({
      type: "set-pile-visibility",
      pileId: `${play.dummySeat}-hand`,
      visibility: "public",
    });
    nextState.play = { ...play, dummyRevealed: true };
  }

  let nextPlayer: string | null = null;
  if (trickCards.length === 4) {
    const winner = resolveTrickWinner(
      trickCards,
      rulesState.contract!.trumpSuit
    );
    nextState.recap = [
      ...nextState.recap,
      formatTrickSummary(rulesState.currentTrickNumber, trickCards, winner),
    ];
    const side = partnership(winner)!;

    // Announce trick winner
    engineEvents.push({
      type: "announce",
      text: phrase("Trick won by {player}", { player: seatRef(winner) }),
      anchor: { type: "pile", pileId: "trick" },
    });

    // Each seat keeps the tricks it wins, so they go to the winner, dummy
    // included; the sides' trick counts are kept in the rules state.
    engineEvents.push(
      ...collectTrick({
        state,
        toPileId: `${winner}-won`,
        cardIds: trickCards.map((c) => c.cardId),
        captioned: true,
        trickPileId: "trick",
      })
    );
    nextState.tricksNS += side === "NS" ? 1 : 0;
    nextState.tricksEW += side === "EW" ? 1 : 0;
    nextState.currentTrick = { cards: [], leadSuit: null };
    nextState.currentTrickNumber++;
    nextState.trickLeader = winner;
    if (nextState.currentTrickNumber > 13) {
      const dealSummary = calculateDealScore(nextState);
      if (nextState.rubberFinished) {
        nextState.recap = [...nextState.recap, dealSummary, nextState.result!];
        const { NS: totalNS, EW: totalEW } = rubberTotals(nextState);
        engineEvents.push(
          totalNS === totalEW
            ? { type: "set-winner", winner: null, outcome: { kind: "tie" } }
            : totalNS > totalEW
              ? {
                  type: "set-winner",
                  winner: "NS",
                  outcome: { kind: "won", winners: ["N", "S"] },
                }
              : {
                  type: "set-winner",
                  winner: "EW",
                  outcome: { kind: "won", winners: ["E", "W"] },
                }
        );
        nextPlayer = null;
      } else {
        const rState = markNextDealPending(nextState, {
          summary: dealSummary,
        });
        return {
          valid: true,
          engineEvents: [
            ...engineEvents,
            { type: "set-rules-state", rulesState: rState },
            { type: "set-current-player", player: rState.dealerSeat },
          ],
        };
      }
    } else {
      nextPlayer = decisionMakerForSeat(winner, declarer, play.dummySeat);
      nextState.play = {
        ...(nextState.play ?? play),
        turnSeat: winner as BridgeSeat,
      };
    }
  } else {
    const nextSeat = NEXT_PLAYER[play.turnSeat as BridgeSeat];
    nextPlayer = decisionMakerForSeat(nextSeat, declarer, play.dummySeat);
    nextState.play = { ...(nextState.play ?? play), turnSeat: nextSeat };
  }

  return {
    valid: true,
    engineEvents: [
      ...engineEvents,
      { type: "set-rules-state", rulesState: nextState },
      { type: "set-current-player", player: nextPlayer },
    ],
  };
}

/** How strongly `card` stands in a trick led in `leadSuit`. */
function trickPower(
  card: { suit: string; rank: string },
  leadSuit: string | null,
  trump: Denomination
): number {
  const rank = RANK_ORDER.indexOf(card.rank as (typeof RANK_ORDER)[number]);
  if (trump !== "no-trump" && card.suit === trump) return 200 + rank;
  return card.suit === leadSuit ? 100 + rank : rank;
}

/**
 * A plausible card for the seat to play in a bot's playout: second hand
 * low, later hands win as cheaply as they can unless partner already wins,
 * and a card that can't win is the lowest, kept off trumps. Leads are left
 * to chance.
 */
function plausibleCard(
  state: GameState,
  rulesState: BridgeRulesState,
  intents: ClientIntent[],
  random: () => number
): ClientIntent | null {
  const { play, contract, currentTrick } = rulesState;
  if (rulesState.phase !== "play" || !play || !contract) return null;
  const options = intents.flatMap((intent) => {
    const card =
      intent.type === "move" && intent.cardId !== undefined
        ? state.cards[intent.cardId]
        : undefined;
    return card ? [{ intent, card }] : [];
  });
  if (options.length === 0 || options.length !== intents.length) return null;
  if (currentTrick.cards.length === 0) {
    return options[Math.floor(random() * options.length)].intent;
  }
  const trump = contract.trumpSuit;
  const lead = currentTrick.leadSuit;
  const winner = resolveTrickWinner(currentTrick.cards, trump);
  const best = Math.max(
    ...currentTrick.cards.map((card) => trickPower(card, lead, trump))
  );
  const power = (card: { suit: string; rank: string }) =>
    trickPower(card, lead, trump);
  // The cheapest card to give up: lowest rank, a trump only when nothing else.
  const cheapest = [...options].sort(
    (a, b) =>
      (a.card.suit === trump ? 1 : 0) - (b.card.suit === trump ? 1 : 0) ||
      RANK_ORDER.indexOf(a.card.rank as (typeof RANK_ORDER)[number]) -
        RANK_ORDER.indexOf(b.card.rank as (typeof RANK_ORDER)[number])
  )[0].intent;
  const partnerWins = partnership(winner) === partnership(play.turnSeat);
  if (partnerWins || currentTrick.cards.length === 1) return cheapest;
  const winners = options
    .filter((option) => power(option.card) > best)
    .sort((a, b) => power(a.card) - power(b.card));
  return winners[0]?.intent ?? cheapest;
}

const HIGH_CARD_POINTS: Record<string, number> = { A: 4, K: 3, Q: 2, J: 1 };
const SUITS = ["clubs", "diamonds", "hearts", "spades"] as const;
type Suit = (typeof SUITS)[number];
const isMajor = (suit: Denomination) => suit === "hearts" || suit === "spades";

function callFor(level: number, denom: Denomination): string {
  return `${level}${denom === "no-trump" ? "NT" : denom[0].toUpperCase()}`;
}

/**
 * The contract a partnership with `points` high-card points between them
 * aims for in `denom`: a part-score, game (3NT, four of a major, five of a
 * minor) or slam.
 */
function targetLevel(points: number, denom: Denomination): number {
  if (points >= 37) return 7;
  if (points >= 33) return 6;
  if (denom === "no-trump") {
    if (points >= 25) return 3;
    return points >= 23 ? 2 : 1;
  }
  if (isMajor(denom)) {
    if (points >= 25) return 4;
    return points >= 23 ? 3 : 2;
  }
  if (points >= 29) return 5;
  if (points >= 27) return 4;
  return points >= 23 ? 3 : 2;
}

/**
 * A modest natural bidding system for a bot, from its own hand and the
 * calls so far, both of which the seat knows:
 * - open with 12 high-card points, or 11 and a six-card suit: 1NT on a
 *   balanced 15-17, 2NT on a balanced 20-21, else one of the longest suit;
 * - otherwise read partner's strength and suits from partner's calls, find
 *   a fit of eight cards (a major first, then no-trump, then a minor), and
 *   bid the contract the pair's points reach, if it outbids the auction;
 * - over the opponents' opening, overcall a five-card suit at the two level
 *   with 12 points, double a contract they push to the five level when
 *   holding 12, and never redouble.
 * Returns a call id, "pass" or "double".
 */
function botCall(
  hand: Array<{ suit: string; rank: string }>,
  seat: string,
  bidding: BridgeRulesState["bidding"]
): string {
  const points = hand.reduce(
    (sum, card) => sum + (HIGH_CARD_POINTS[card.rank] ?? 0),
    0
  );
  const length = (suit: string) =>
    hand.filter((card) => card.suit === suit).length;
  const lengths = SUITS.map(length);
  const balanced =
    Math.min(...lengths) >= 2 && lengths.filter((n) => n === 2).length <= 1;
  const longest = [...SUITS].sort(
    (a, b) => length(b) - length(a) || SUITS.indexOf(b) - SUITS.indexOf(a)
  )[0];
  const highest = bidding.highestBid;
  const ours = (player: string) => partnership(player) === partnership(seat);
  const outbids = (level: number, denom: Denomination) =>
    level <= 7 && isHigherBid({ level, denom }, highest);

  const partner = partnerSeat(seat);
  const partnerCalls = bidding.history.filter(
    (entry) => entry.player === partner && entry.call !== "pass"
  );
  const firstBidder = bidding.history.find((entry) =>
    parseBid(entry.call)
  )?.player;

  if (highest && !ours(highest.bidder)) {
    if (
      highest.level >= 5 &&
      !highest.doubled &&
      points >= 12 &&
      partnerCalls.length === 0
    )
      return "double";
    if (partnerCalls.length === 0) {
      if (points >= 12 && length(longest) >= 5) {
        for (const level of [1, 2]) {
          if (outbids(level, longest)) return callFor(level, longest);
        }
      }
      return "pass";
    }
  }

  if (partnerCalls.length === 0) {
    if (firstBidder !== undefined && !ours(firstBidder)) return "pass";
    if (
      bidding.history.some(
        (entry) => entry.player === seat && entry.call !== "pass"
      )
    )
      return "pass";
    const opens = points >= 12 || (points >= 11 && length(longest) >= 6);
    if (!opens) return "pass";
    if (balanced && points >= 15 && points <= 17 && outbids(1, "no-trump"))
      return "1NT";
    if (balanced && points >= 20 && points <= 21 && outbids(2, "no-trump"))
      return "2NT";
    for (const level of [1, 2]) {
      if (outbids(level, longest)) return callFor(level, longest);
    }
    return "pass";
  }

  // Partner's strength and suits as their first call showed them: an
  // opening or overcall shows an opening hand, a response to this seat's
  // bid much less, more the higher it goes.
  const shown = parseBid(partnerCalls[0].call);
  const partnerOpened = firstBidder === partner;
  const responded = !partnerOpened && ours(firstBidder ?? "");
  const myBids = bidding.history.flatMap((entry) => {
    const bid = entry.player === seat ? parseBid(entry.call) : null;
    return bid ? [bid] : [];
  });
  let partnerPoints = 9;
  const partnerLength = new Map<string, number>(SUITS.map((s) => [s, 2]));
  if (shown?.denomination === "no-trump") {
    partnerPoints = responded
      ? [8, 11, 13][Math.min(shown.level, 3) - 1]
      : shown.level === 1
        ? 16
        : 20;
    for (const suit of SUITS) partnerLength.set(suit, 3);
  } else if (shown) {
    const raise = myBids.some((bid) => bid.denomination === shown.denomination);
    partnerPoints = !responded
      ? partnerOpened && shown.level === 1
        ? 13
        : 12
      : shown.level === 1 || raise
        ? 8
        : shown.level === 2
          ? 11
          : 12;
    partnerLength.set(
      shown.denomination,
      raise ? 3 : isMajor(shown.denomination) || !partnerOpened ? 5 : 4
    );
  }
  for (const call of partnerCalls.slice(1)) {
    const bid = parseBid(call.call);
    if (bid && bid.denomination !== "no-trump")
      partnerLength.set(
        bid.denomination,
        Math.max(partnerLength.get(bid.denomination)!, 4)
      );
  }
  const total = points + partnerPoints;
  if (total < 20) return "pass";

  const fit = (suit: Suit) => length(suit) + partnerLength.get(suit)! >= 8;
  const majorFit = (["spades", "hearts"] as const).find(fit);
  const minorFit = (["diamonds", "clubs"] as const).find(fit);
  let denom: Denomination;
  if (majorFit) denom = majorFit;
  else if (minorFit && (total < 25 || total >= 29)) denom = minorFit;
  else if (balanced || shown?.denomination === "no-trump" || total >= 25)
    denom = "no-trump";
  else denom = longest;

  let level = targetLevel(total, denom);
  // A new suit above the one level promises ten points; a weaker hand
  // without a fit settles for 1NT, or passes.
  const newSuit =
    denom !== "no-trump" && denom !== majorFit && denom !== minorFit;
  if (newSuit && points < 10 && !outbids(1, denom))
    return outbids(1, "no-trump") ? "1NT" : "pass";
  if (newSuit && outbids(1, denom) && total < 25) level = 1;
  if (
    highest &&
    ours(highest.bidder) &&
    !isHigherBid({ level, denom }, highest)
  )
    return "pass";
  if (!outbids(level, denom)) return "pass";
  return callFor(level, denom);
}

export const bridgeRules: GameRuleModule = {
  botIntent(world, seat, intents) {
    const rulesState = getBridgeRulesState(world.rulesState);
    if (rulesState.phase !== "bidding") return null;
    const hand = (world.piles[`${seat}-hand`]?.cardIds ?? []).flatMap((id) =>
      world.cards[id] ? [world.cards[id]] : []
    );
    const call = botCall(hand, seat, rulesState.bidding);
    const byAction = (action: string) =>
      intents.find(
        (intent) => intent.type === "action" && intent.action === action
      );
    return byAction(call) ?? byAction("pass") ?? null;
  },

  evaluateForSeat(state, seat) {
    const rulesState = getBridgeRulesState(state.rulesState);
    const { contract } = rulesState;
    // Rubber points so far, each trick of the deal, and the step a side
    // makes by securing its contract or setting it.
    const worth = (side: Partnership) => {
      const ns = side === "NS";
      let total = ns
        ? rulesState.aboveNS +
          rulesState.belowTotalNS +
          500 * rulesState.gamesNS
        : rulesState.aboveEW +
          rulesState.belowTotalEW +
          500 * rulesState.gamesEW;
      const taken = ns ? rulesState.tricksNS : rulesState.tricksEW;
      total += 30 * taken;
      if (contract && rulesState.phase === "play") {
        const declaring = contract.declarerSide === side;
        const needed = declaring
          ? contract.targetTricks
          : 14 - contract.targetTricks;
        if (taken >= needed) total += 100;
      }
      return total;
    };
    const side = partnership(seat);
    if (!side) return 0.5;
    return standingFromLead(
      worth(side) - worth(side === "NS" ? "EW" : "NS"),
      150
    );
  },

  playoutIntent(state, _seat, intents, random) {
    return plausibleCard(
      state,
      getBridgeRulesState(state.rulesState),
      intents,
      random
    );
  },

  deriveSeatStatusForView(gameState) {
    const { tricksNS, tricksEW } = getBridgeRulesState(gameState.rulesState);
    return seatNotes(
      gameState.players.map((player) => player.id),
      (seatId) => {
        const side = partnership(seatId);
        if (!side) return null;
        return tricks(side === "NS" ? tricksNS : tricksEW);
      }
    );
  },

  deriveSeatCallsForView(gameState) {
    const { phase, bidding } = getBridgeRulesState(gameState.rulesState);
    if (phase === "play") return {};
    const calls: Record<string, Text[]> = {};
    for (const { player, call } of bidding.history) {
      (calls[player] ??= []).push(formatBidCallForLog(call));
    }
    return calls;
  },

  deriveTurnPromptForView(gameState) {
    const { phase, contract } = getBridgeRulesState(gameState.rulesState);
    if (phase === "bidding") return phrase("place your bid");
    if (phase !== "contract") return null;
    if (!contract) return phrase("start the play");
    const doubled = contract.redoubled ? " XX" : contract.doubled ? " X" : "";
    return phrase("start the play ({contract} by {player})", {
      contract: `${formatBid(contract.level, contract.trumpSuit)}${doubled}`,
      player: seatRef(contract.declarer),
    });
  },

  deriveSeatRoleForView(gameState) {
    const { phase, play } = getBridgeRulesState(gameState.rulesState);
    return phase === "play" && play
      ? { [play.dummySeat]: phrase("dummy") }
      : {};
  },

  deriveTurnSeatForView(gameState) {
    const { phase, play } = getBridgeRulesState(gameState.rulesState);
    return phase === "play" ? (play?.turnSeat ?? null) : null;
  },

  formatGameLog(
    initialState: GameState,
    events: GameEvent[],
    _genericEntries: GameLogEntry[],
    options?: {
      importedEventCount?: number;
      importedExecutedIntentCount?: number;
      executedIntents?: PersistedExecutedIntent[];
      viewerId?: string;
    }
  ): GameLogEntry[] {
    const importedEventCount = Math.max(
      0,
      Math.trunc(options?.importedEventCount ?? 0)
    );
    return formatBridgeGameLog(initialState, events, importedEventCount);
  },

  listLegalIntentsForPlayer(
    state: ValidationState,
    playerId: string
  ): ClientIntent[] {
    const intents: ClientIntent[] = [];
    if (
      state.winner ||
      (state.currentPlayer && state.currentPlayer !== playerId)
    )
      return intents;

    const rulesState = getBridgeRulesState(state.rulesState);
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

    if (rulesState.phase === "bidding" || rulesState.phase === "contract") {
      const actions = deriveActions(rulesState, playerId);
      for (const c of actions.cells) {
        const candidate: ClientIntent = {
          type: "action",
          gameId,
          playerId,
          action: c.id,
        };
        if (this.validate(state, candidate).valid) {
          intents.push(candidate);
        }
      }
      return intents;
    }

    if (rulesState.phase === "play" && rulesState.play) {
      const play = rulesState.play;
      // In bridge, declarer plays for dummy. So we need to consider moves from multiple piles.
      const declarer = rulesState.contract?.declarer;
      const dummySeat = play.dummySeat;
      const turnSeat = play.turnSeat;

      // Only the person responsible for the turn seat can play
      const manager = decisionMakerForSeat(turnSeat, declarer!, dummySeat);
      if (manager !== playerId) return [];

      // Candidate: any card from the hand that's supposed to play
      const hand = state.piles[`${turnSeat}-hand`]?.cards ?? [];
      for (const c of hand) {
        const candidate: ClientIntent = {
          type: "move",
          gameId,
          playerId,
          fromPileId: `${turnSeat}-hand`,
          toPileId: "trick",
          cardId: c.id,
        };
        if (this.validate(state, candidate).valid) {
          intents.push(candidate);
        }
      }
    }
    return intents;
  },

  deriveDisplay(state: ValidationState) {
    const rulesState = getBridgeRulesState(state.rulesState);
    return {
      actions: deriveActions(rulesState, state.currentPlayer),
      scoreboards: deriveScoreboards(rulesState),
    };
  },

  validate(state: ValidationState, intent: ClientIntent): ValidationResult {
    const rulesState = getBridgeRulesState(state.rulesState);
    if (!rulesState.hasDealt) {
      if (intent.type === "action" && intent.action === "start-game") {
        const events: EngineEvent[] = gatherAllCards(state);

        // Reset all hand visibilities to owner-only for the new deal.
        const seats: BridgeSeat[] = ["N", "E", "S", "W"];
        for (const seat of seats) {
          events.push({
            type: "set-pile-visibility",
            pileId: `${seat}-hand`,
            visibility: "owner",
          });
        }

        const nextDealNumber =
          rulesState.dealNumber === 0 ? 1 : rulesState.dealNumber;

        const shuffledCardIds = shuffleAllCards(
          state,
          nextDealNumber,
          "BRIDGE"
        );

        const order = ["N-hand", "E-hand", "S-hand", "W-hand"] as const;
        const { events: dealEvents } = distributeRoundRobin(
          shuffledCardIds,
          order,
          13
        );
        events.push(...dealEvents);

        const baseRulesState = { ...rulesState };
        delete (baseRulesState as Partial<BridgeRulesState>).trickLeader;
        const nextRS: BridgeRulesState = {
          ...baseRulesState,
          hasDealt: true,
          dealNumber: nextDealNumber,
          phase: "bidding",
          bidding: { history: [], highestBid: null, passesInRow: 0 },
          contract: null,
          play: null,
          currentTrick: { cards: [], leadSuit: null },
          currentTrickNumber: 1,
          tricksNS: 0,
          tricksEW: 0,
          result: null,
        };
        nextRS.recap = [
          ...nextRS.recap,
          phrase("Hand {n} started (dealer {player}).", {
            n: nextDealNumber,
            player: nextRS.dealerSeat,
          }),
        ];
        events.push({ type: "set-rules-state", rulesState: nextRS });
        return {
          valid: true,
          engineEvents: [
            ...events,
            { type: "set-current-player", player: nextRS.dealerSeat },
          ],
        };
      }
      return {
        valid: false,
        reason: phrase("The game hasn't started yet."),
        engineEvents: [],
      };
    }
    if (rulesState.phase === "bidding")
      return handleBidding(state, intent, rulesState);
    if (rulesState.phase === "contract")
      return handleContract(state, intent, rulesState);
    return handlePlay(state, intent, rulesState);
  },
};

export const bridgePlugin: GamePlugin = {
  id: "bridge",
  ruleModule: bridgeRules,
  validationHints: {
    sharedPileIds: ["trick", "deck", "N-won", "E-won", "S-won", "W-won"],
    isPileAlwaysVisibleToRules: (pid) => pid.endsWith("-hand"),
    buildPlayedByLookup: (s: GameState) => {
      const l = new Map<number, string | null>();
      const rs = (s.rulesState as BridgeRulesState | null) ?? null;
      const cards = rs?.currentTrick?.cards;
      if (Array.isArray(cards))
        cards.forEach((c) => l.set(c.cardId, c.player ?? null));
      return l;
    },
  },
};

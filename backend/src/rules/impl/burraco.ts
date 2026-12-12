import { RANK_TO_NUM, wildCardRule, type SimpleCard } from "../util/melds.js";
import type {
  GameRuleModule,
  GamePlugin,
  ValidationHints,
} from "../interface.js";
import type { ValidationState } from "../../validation-state.js";
import type {
  ActionGrid,
  ClientIntent,
  Scoreboard,
  ScoreboardCell,
} from "../../../../shared/schemas.js";
import type {
  EngineEvent,
  ValidationResult,
} from "../../../../shared/validation.js";
import { formatCard } from "../../util/card-notation.js";
import { stringToSeed } from "../../util/random.js";
import {
  gatherAllCards,
  shuffleAllCards,
  distributeRoundRobin,
} from "../util/dealing.js";
import { projectPilesAfterEvents, type ProjectedPiles } from "../util/piles.js";
import { points, seatNotes } from "../util/seat-status.js";
import { cardsOf, standingFromLead } from "../util/standing.js";
import {
  isPhrase,
  phrase,
  seatRef,
  withSeatRefs,
  type Text,
} from "../../../../shared/phrase.js";

/** Play and the deal go round the table, so partners never move back to back. */
const PLAYERS = ["S", "W", "N", "E"] as const;
const TEAMS = ["A", "B"] as const;
type Team = (typeof TEAMS)[number];
const MELD_SLOTS = 12;
const EMPTY_ACTIONS: ActionGrid = { rows: 0, cols: 0, cells: [] };
const POZZETTO_PILES = ["pozzetto-1", "pozzetto-2"] as const;
/** Turns in a row that take a one-card discard pile before the hand stops. */
const STALEMATE_TURNS = 4;

type TurnPhase = "must-draw" | "meld-or-discard";
type Phase = "dealing" | "playing" | "ended";

interface BurracoRulesState {
  phase: Phase;
  hasDealt: boolean;
  dealNumber: number;
  dealerIndex: number;
  turnPhase: TurnPhase;
  totalScores: Record<Team, number>;
  lastHandScores: Record<Team, number>;
  hasTakenPozzetto: Record<Team, boolean>;
  /** The seat that emptied its hand on a discard and waits for the pozzetto. */
  pendingPozzettoPickup: Record<Team, string | null>;
  pozzettoPileByTeam: Record<Team, string | null>;
  discardTakenAtTurnStart: boolean;
  discardTakeWasSingle: boolean;
  topDiscardTakenCardId: number | null;
  /** Turns in a row, just ended, that took a one-card discard pile. */
  singleDiscardTurns: number;
  terminalAfterDiscard: boolean;
  result: Text | null;
  recap: Text[];
}

type MeldType = "set" | "sequence";

interface MeldClassification {
  valid: boolean;
  type: MeldType | null;
  dirty: boolean;
  setRank: string | null;
}

interface SequenceInterpretation {
  suit: string;
  wildCardId: number | null;
  representedRank: number | null;
  naturalRanksByCardId: Record<number, number>;
}

interface SequenceAnalysis {
  valid: boolean;
  dirty: boolean;
  interpretations: SequenceInterpretation[];
}

const CARD_POINTS: Record<string, number> = {
  JOKER: 30,
  "2": 20,
  A: 15,
  K: 10,
  Q: 10,
  J: 10,
  "10": 10,
  "9": 10,
  "8": 10,
  "7": 5,
  "6": 5,
  "5": 5,
  "4": 5,
  "3": 5,
};

function teamFor(playerId: string): Team {
  return playerId === "S" || playerId === "N" ? "A" : "B";
}

function teamSeats(team: Team): string[] {
  return PLAYERS.filter((seat) => teamFor(seat) === team);
}

function partnerOf(playerId: string): string {
  return teamSeats(teamFor(playerId)).find((seat) => seat !== playerId)!;
}

function teamLabel(team: Team): Text {
  const [a, b] = teamSeats(team);
  return phrase("Team {team} ({a} + {b})", {
    team,
    a: seatRef(a),
    b: seatRef(b),
  });
}

function nextPlayer(current: string): string {
  const idx = PLAYERS.indexOf(current as (typeof PLAYERS)[number]);
  return PLAYERS[(idx + 1) % PLAYERS.length];
}

function meldPileIdsForTeam(team: Team): string[] {
  const ids: string[] = [];
  for (let i = 1; i <= MELD_SLOTS; i++) {
    ids.push(`${team}-meld-${i}`);
  }
  return ids;
}

function isTeamMeldPile(pileId: string, team: Team): boolean {
  return pileId.startsWith(`${team}-meld-`);
}

function cardPoints(card: SimpleCard): number {
  return CARD_POINTS[card.rank] ?? 0;
}

function isJoker(card: SimpleCard): boolean {
  return card.rank === "JOKER";
}

const isWild = wildCardRule("all");

function cardsInPile(state: ValidationState, pileId: string): SimpleCard[] {
  return (
    state.piles[pileId]?.cards?.map((c) => ({
      id: c.id,
      rank: c.rank,
      suit: c.suit,
    })) ?? []
  );
}

function idsInProjectedPile(
  projected: ProjectedPiles,
  pileId: string
): number[] {
  return projected[pileId]?.cardIds ?? [];
}

function cardsFromIds(state: ValidationState, ids: number[]): SimpleCard[] {
  return ids
    .map((id) => state.allCards[id])
    .filter((c): c is { id: number; rank: string; suit: string } => Boolean(c))
    .map((c) => ({ id: c.id, rank: c.rank, suit: c.suit }));
}

function teamRecord<T>(
  raw: unknown,
  valid: (value: unknown) => value is T,
  fallback: T
): Record<Team, T> {
  const obj =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    A: valid(obj.A) ? obj.A : fallback,
    B: valid(obj.B) ? obj.B : fallback,
  };
}

const isNumber = (value: unknown): value is number => typeof value === "number";
const isBoolean = (value: unknown): value is boolean =>
  typeof value === "boolean";
const isSeatOrNull = (value: unknown): value is string | null =>
  value === null || typeof value === "string";

function freshHandState(): Pick<
  BurracoRulesState,
  | "hasTakenPozzetto"
  | "pendingPozzettoPickup"
  | "pozzettoPileByTeam"
  | "discardTakenAtTurnStart"
  | "discardTakeWasSingle"
  | "topDiscardTakenCardId"
  | "singleDiscardTurns"
  | "terminalAfterDiscard"
> {
  return {
    hasTakenPozzetto: { A: false, B: false },
    pendingPozzettoPickup: { A: null, B: null },
    pozzettoPileByTeam: { A: null, B: null },
    discardTakenAtTurnStart: false,
    discardTakeWasSingle: false,
    topDiscardTakenCardId: null,
    singleDiscardTurns: 0,
    terminalAfterDiscard: false,
  };
}

function getRulesState(raw: unknown): BurracoRulesState {
  const base: BurracoRulesState = {
    phase: "dealing",
    hasDealt: false,
    dealNumber: 0,
    dealerIndex: 0,
    turnPhase: "must-draw",
    totalScores: { A: 0, B: 0 },
    lastHandScores: { A: 0, B: 0 },
    ...freshHandState(),
    result: null,
    recap: [],
  };

  if (!raw || typeof raw !== "object") return base;
  const obj = raw as Partial<BurracoRulesState>;

  return {
    ...base,
    ...obj,
    phase: obj.phase ?? base.phase,
    hasDealt: obj.hasDealt ?? base.hasDealt,
    dealNumber:
      typeof obj.dealNumber === "number" ? obj.dealNumber : base.dealNumber,
    dealerIndex:
      typeof obj.dealerIndex === "number" ? obj.dealerIndex : base.dealerIndex,
    turnPhase: obj.turnPhase ?? base.turnPhase,
    totalScores: teamRecord(obj.totalScores, isNumber, 0),
    lastHandScores: teamRecord(obj.lastHandScores, isNumber, 0),
    hasTakenPozzetto: teamRecord(obj.hasTakenPozzetto, isBoolean, false),
    pendingPozzettoPickup: teamRecord(
      obj.pendingPozzettoPickup,
      isSeatOrNull,
      null
    ),
    pozzettoPileByTeam: teamRecord(obj.pozzettoPileByTeam, isSeatOrNull, null),
    discardTakenAtTurnStart:
      typeof obj.discardTakenAtTurnStart === "boolean"
        ? obj.discardTakenAtTurnStart
        : base.discardTakenAtTurnStart,
    discardTakeWasSingle:
      typeof obj.discardTakeWasSingle === "boolean"
        ? obj.discardTakeWasSingle
        : base.discardTakeWasSingle,
    topDiscardTakenCardId:
      typeof obj.topDiscardTakenCardId === "number"
        ? obj.topDiscardTakenCardId
        : null,
    singleDiscardTurns:
      typeof obj.singleDiscardTurns === "number" ? obj.singleDiscardTurns : 0,
    terminalAfterDiscard:
      typeof obj.terminalAfterDiscard === "boolean"
        ? obj.terminalAfterDiscard
        : base.terminalAfterDiscard,
    result:
      typeof obj.result === "string" || isPhrase(obj.result)
        ? obj.result
        : null,
    recap: Array.isArray(obj.recap)
      ? obj.recap.filter(
          (entry): entry is Text => typeof entry === "string" || isPhrase(entry)
        )
      : base.recap,
  };
}

function trimRecap(recap: Text[]): Text[] {
  const MAX_RECAP = 80;
  return recap.length > MAX_RECAP
    ? recap.slice(recap.length - MAX_RECAP)
    : recap;
}

function currentTurnGuidance(
  rulesState: BurracoRulesState,
  players: readonly string[]
): Text {
  if (!rulesState.hasDealt) return phrase("Waiting for the deal");
  if (rulesState.phase === "ended")
    return rulesState.result
      ? withSeatRefs(
          rulesState.result,
          players.map((id) => ({ id }))
        )
      : phrase("Game over");
  if (rulesState.turnPhase === "must-draw") {
    return phrase("Draw from the deck or take the whole discard pile");
  }
  return phrase("Meld cards, then discard one to end your turn");
}

function buildScoreboards(
  state: ValidationState,
  rulesState: BurracoRulesState
): Scoreboard[] {
  const players: readonly string[] = PLAYERS;
  const currentPlayer = state.currentPlayer;
  const cells: ScoreboardCell[] = [
    { row: 0, col: 0, text: phrase("Team"), role: "header" },
  ];
  const rows: Array<[Text, (team: Team) => Text]> = [
    [phrase("Total"), (team) => String(rulesState.totalScores[team])],
    [phrase("Last hand"), (team) => String(rulesState.lastHandScores[team])],
    [
      phrase("Pozzetto"),
      (team) =>
        rulesState.hasTakenPozzetto[team]
          ? phrase("taken")
          : phrase("not taken"),
    ],
  ];
  TEAMS.forEach((team, i) => {
    cells.push({
      row: 0,
      col: i + 1,
      text: teamLabel(team),
      role: "header",
      align: "center",
    });
    rows.forEach(([, value], r) => {
      cells.push({
        row: r + 1,
        col: i + 1,
        text: value(team),
        role: "body",
        align: "center",
      });
    });
  });
  rows.forEach(([label], r) => {
    cells.push({ row: r + 1, col: 0, text: label, role: "body" });
  });

  const phaseText =
    rulesState.phase === "playing"
      ? phrase("Turn: {player} ({hint})", {
          player: currentPlayer ? seatRef(currentPlayer) : "-",
          hint: currentTurnGuidance(rulesState, players),
        })
      : currentTurnGuidance(rulesState, players);

  const statusRow = rows.length + 1;
  cells.push({ row: statusRow, col: 0, text: phrase("Status"), role: "body" });
  cells.push({
    row: statusRow,
    col: 1,
    colspan: 2,
    text: phaseText,
    role: "body",
  });

  return [
    {
      id: "burraco-score",
      title: phrase("Burraco score"),
      rows: statusRow + 1,
      cols: 3,
      cells,
    },
  ];
}

function computeCardVisuals(
  state: ValidationState,
  projected: ProjectedPiles
): Record<number, { rotationDeg?: number }> {
  const visuals: Record<number, { rotationDeg?: number }> = {};

  for (const team of TEAMS) {
    for (const pileId of meldPileIdsForTeam(team)) {
      const ids = idsInProjectedPile(projected, pileId);
      if (ids.length < 7) continue;

      const cards = cardsFromIds(state, ids);
      const classification = classifyMeld(cards);
      if (!classification.valid) continue;

      const markerCount = classification.dirty ? 1 : 2;
      const markerIds: number[] = [];

      // Keep markers visually clear: prefer natural cards over wild cards.
      for (
        let i = ids.length - 1;
        i >= 0 && markerIds.length < markerCount;
        i--
      ) {
        const card = cards[i];
        const cardId = ids[i];
        if (!card || typeof cardId !== "number") continue;
        if (!isWild(card)) {
          markerIds.push(cardId);
        }
      }

      // Fallback if there are not enough natural cards (defensive).
      for (
        let i = ids.length - 1;
        i >= 0 && markerIds.length < markerCount;
        i--
      ) {
        const cardId = ids[i];
        if (typeof cardId !== "number") continue;
        if (!markerIds.includes(cardId)) {
          markerIds.push(cardId);
        }
      }

      for (const cardId of markerIds) {
        if (typeof cardId === "number") {
          visuals[cardId] = { rotationDeg: 90 };
        }
      }
    }
  }

  return visuals;
}

function pushDerivedEvents(
  state: ValidationState,
  rulesState: BurracoRulesState,
  events: EngineEvent[]
): void {
  const projected = projectPilesAfterEvents(state, events);
  events.push({
    type: "set-card-visuals",
    visuals: computeCardVisuals(state, projected),
  });
  events.push({ type: "set-rules-state", rulesState });
}

function classifySet(cards: SimpleCard[]): MeldClassification {
  if (cards.length < 3) {
    return { valid: false, type: null, dirty: false, setRank: null };
  }

  const wilds = cards.filter(isWild);
  if (wilds.length > 1) {
    return { valid: false, type: null, dirty: false, setRank: null };
  }

  const naturals = cards.filter((c) => !isWild(c));
  if (naturals.length === 0) {
    return { valid: false, type: null, dirty: false, setRank: null };
  }

  const rank = naturals[0]?.rank ?? null;
  if (!rank || rank === "2" || rank === "JOKER") {
    return { valid: false, type: null, dirty: false, setRank: null };
  }

  if (!naturals.every((c) => c.rank === rank)) {
    return { valid: false, type: null, dirty: false, setRank: null };
  }

  if (cards.length > 9) {
    return { valid: false, type: null, dirty: false, setRank: null };
  }

  return {
    valid: true,
    type: "set",
    dirty: wilds.length > 0,
    setRank: rank,
  };
}

function sequenceRankMatchesCard(
  card: SimpleCard,
  suit: string,
  representedRank: number
): boolean {
  if (card.suit !== suit) return false;
  if (representedRank === 1 || representedRank === 14) {
    return card.rank === "A";
  }
  if (representedRank === 2) {
    return card.rank === "2";
  }
  return RANK_TO_NUM[card.rank] === representedRank;
}

function buildSequenceInterpretations(
  cards: SimpleCard[]
): SequenceInterpretation[] {
  if (cards.length < 3 || cards.length > 14) return [];

  const suitCandidates = Array.from(
    new Set(cards.filter((card) => !isJoker(card)).map((card) => card.suit))
  );
  if (suitCandidates.length === 0) return [];

  const interpretations: SequenceInterpretation[] = [];
  const seen = new Set<string>();

  for (const suit of suitCandidates) {
    const assignments: Array<{
      wildCardId: number | null;
      naturals: Array<{ id: number; rank: number }>;
    }> = [];

    function backtrack(
      idx: number,
      wildCardId: number | null,
      naturals: Array<{ id: number; rank: number }>
    ): void {
      if (idx >= cards.length) {
        assignments.push({
          wildCardId,
          naturals: [...naturals],
        });
        return;
      }

      const card = cards[idx];
      if (!card) return;

      if (isJoker(card)) {
        if (wildCardId !== null) return;
        backtrack(idx + 1, card.id, naturals);
        return;
      }

      if (card.rank === "2") {
        if (card.suit === suit) {
          naturals.push({ id: card.id, rank: 2 });
          backtrack(idx + 1, wildCardId, naturals);
          naturals.pop();
        }
        if (wildCardId === null) {
          backtrack(idx + 1, card.id, naturals);
        }
        return;
      }

      if (card.suit !== suit) return;
      const rank = RANK_TO_NUM[card.rank];
      if (!rank) return;
      naturals.push({ id: card.id, rank });
      backtrack(idx + 1, wildCardId, naturals);
      naturals.pop();
    }

    backtrack(0, null, []);

    for (const assignment of assignments) {
      if (assignment.naturals.length < 2) continue;
      if (
        (assignment.wildCardId === null &&
          assignment.naturals.length !== cards.length) ||
        (assignment.wildCardId !== null &&
          assignment.naturals.length !== cards.length - 1)
      ) {
        continue;
      }

      const hasAce = assignment.naturals.some((entry) => entry.rank === 1);
      const aceModes: Array<"low" | "high"> = hasAce
        ? ["low", "high"]
        : ["low"];

      for (const aceMode of aceModes) {
        const mappedNaturals = assignment.naturals.map((entry) => ({
          id: entry.id,
          rank: entry.rank === 1 && aceMode === "high" ? 14 : entry.rank,
        }));
        const ranks = mappedNaturals.map((entry) => entry.rank);
        if (new Set(ranks).size !== ranks.length) continue;

        const naturalRanksByCardId: Record<number, number> = {};
        for (const entry of mappedNaturals) {
          naturalRanksByCardId[entry.id] = entry.rank;
        }

        if (assignment.wildCardId === null) {
          const min = Math.min(...ranks);
          const max = Math.max(...ranks);
          if (min < 1 || max > 14) continue;
          if (max - min + 1 !== cards.length) continue;

          const key = JSON.stringify({
            suit,
            wildCardId: null,
            representedRank: null,
            naturalRanksByCardId,
          });
          if (seen.has(key)) continue;
          seen.add(key);
          interpretations.push({
            suit,
            wildCardId: null,
            representedRank: null,
            naturalRanksByCardId,
          });
          continue;
        }

        const rankSet = new Set(ranks);
        if (
          cards.length === 14 &&
          rankSet.size === 13 &&
          Array.from({ length: 13 }, (_, i) => i + 1).every((rank) =>
            rankSet.has(rank)
          )
        ) {
          const key = JSON.stringify({
            suit,
            wildCardId: assignment.wildCardId,
            representedRank: null,
            naturalRanksByCardId,
          });
          if (!seen.has(key)) {
            seen.add(key);
            interpretations.push({
              suit,
              wildCardId: assignment.wildCardId,
              representedRank: null,
              naturalRanksByCardId,
            });
          }
        }

        const natMin = Math.min(...ranks);
        const natMax = Math.max(...ranks);
        const naturalsAreConsecutive = natMax - natMin + 1 === ranks.length;
        if (naturalsAreConsecutive) {
          for (const representedRank of [13, 14]) {
            const key = JSON.stringify({
              suit,
              wildCardId: assignment.wildCardId,
              representedRank,
              naturalRanksByCardId,
            });
            if (seen.has(key)) continue;
            seen.add(key);
            interpretations.push({
              suit,
              wildCardId: assignment.wildCardId,
              representedRank,
              naturalRanksByCardId,
            });
          }
        }

        const minNat = Math.min(...ranks);
        const maxNat = Math.max(...ranks);
        const minStart = Math.max(1, maxNat - cards.length + 1);
        const maxStart = Math.min(minNat, 14 - cards.length + 1);
        for (let start = minStart; start <= maxStart; start++) {
          const end = start + cards.length - 1;
          if (ranks.some((rank) => rank < start || rank > end)) continue;

          const missing: number[] = [];
          for (let rank = start; rank <= end; rank++) {
            if (!rankSet.has(rank)) {
              missing.push(rank);
            }
          }
          if (missing.length !== 1) continue;
          const representedRank = missing[0];
          const atEnd = representedRank === start || representedRank === end;
          if (
            atEnd &&
            representedRank !== 1 &&
            representedRank !== 13 &&
            representedRank !== 14
          ) {
            continue;
          }

          const key = JSON.stringify({
            suit,
            wildCardId: assignment.wildCardId,
            representedRank,
            naturalRanksByCardId,
          });
          if (seen.has(key)) continue;
          seen.add(key);
          interpretations.push({
            suit,
            wildCardId: assignment.wildCardId,
            representedRank,
            naturalRanksByCardId,
          });
        }
      }
    }
  }

  return interpretations;
}

function analyzeSequence(cards: SimpleCard[]): SequenceAnalysis {
  const interpretations = buildSequenceInterpretations(cards);
  if (interpretations.length === 0) {
    return { valid: false, dirty: false, interpretations: [] };
  }
  const hasCleanInterpretation = interpretations.some(
    (interpretation) => interpretation.wildCardId === null
  );
  return {
    valid: true,
    dirty: !hasCleanInterpretation,
    interpretations,
  };
}

/**
 * The ranks the wild may stand for in an interpretation. A wild beside a
 * consecutive run of naturals sits at one of its ends; the floating 13/14
 * interpretations then say only that it is at an end, so both ends count.
 */
function wildRanks(interpretation: SequenceInterpretation): number[] {
  if (interpretation.representedRank === null) return [];
  const ranks = Object.values(interpretation.naturalRanksByCardId);
  const min = Math.min(...ranks);
  const max = Math.max(...ranks);
  if (max - min + 1 !== ranks.length) return [interpretation.representedRank];
  return [min - 1, max + 1].filter((rank) => rank >= 1 && rank <= 14);
}

/**
 * The rank the wild stands for as the meld lies on the table: an end wild
 * stands for the rank on its side of the run.
 */
function standingRank(
  interpretation: SequenceInterpretation,
  cardsInOrder: SimpleCard[]
): number | null {
  const ranks = wildRanks(interpretation);
  if (ranks.length < 2) return ranks[0] ?? interpretation.representedRank;
  const wildIndex = cardsInOrder.findIndex(
    (card) => card.id === interpretation.wildCardId
  );
  return wildIndex === 0 ? ranks[0] : ranks[1];
}

function sequenceTransitionIsLegal(
  before: SequenceInterpretation,
  after: SequenceInterpretation,
  movingCards: SimpleCard[],
  beforeCards: SimpleCard[]
): boolean {
  if (before.wildCardId === null) {
    return true;
  }

  if (before.representedRank === null) {
    return after.wildCardId === before.wildCardId;
  }

  const stood = standingRank(before, beforeCards);
  if (
    stood !== null &&
    movingCards.some((card) =>
      sequenceRankMatchesCard(card, before.suit, stood)
    )
  ) {
    return true;
  }

  return (
    after.wildCardId === before.wildCardId &&
    stood !== null &&
    wildRanks(after).includes(stood)
  );
}

function validateSequenceExtension(
  beforeCards: SimpleCard[],
  afterCards: SimpleCard[],
  movingCards: SimpleCard[]
): Text | null {
  const beforeAnalysis = analyzeSequence(beforeCards);
  const afterAnalysis = analyzeSequence(afterCards);
  if (!beforeAnalysis.valid || !afterAnalysis.valid) {
    return phrase("Those cards don't make a run (same suit, in order).");
  }

  for (const before of beforeAnalysis.interpretations) {
    for (const after of afterAnalysis.interpretations) {
      if (sequenceTransitionIsLegal(before, after, movingCards, beforeCards)) {
        return null;
      }
    }
  }

  return phrase(
    "A wild card in a run can only be replaced by the card it stands for."
  );
}

function classifySequence(cards: SimpleCard[]): MeldClassification {
  const analysis = analyzeSequence(cards);
  if (!analysis.valid) {
    return { valid: false, type: null, dirty: false, setRank: null };
  }
  return {
    valid: true,
    type: "sequence",
    dirty: analysis.dirty,
    setRank: null,
  };
}

function classifyMeld(cards: SimpleCard[]): MeldClassification {
  if (cards.length < 3) {
    return { valid: false, type: null, dirty: false, setRank: null };
  }

  const setClassification = classifySet(cards);
  if (setClassification.valid) return setClassification;

  const sequenceClassification = classifySequence(cards);
  if (sequenceClassification.valid) return sequenceClassification;

  return { valid: false, type: null, dirty: false, setRank: null };
}

function buildOrderedIdsForSequenceInterpretation(
  interpretation: SequenceInterpretation
): number[] {
  const naturalEntries = Object.entries(interpretation.naturalRanksByCardId)
    .map(([cardIdRaw, rank]) => ({ cardId: Number(cardIdRaw), rank }))
    .filter((entry) => Number.isInteger(entry.cardId))
    .sort((a, b) => a.rank - b.rank);

  const idsFromNaturals = naturalEntries.map((entry) => entry.cardId);

  if (interpretation.wildCardId === null) {
    return idsFromNaturals;
  }

  // Rare 14-card case where all natural ranks are already present and the wild
  // is an extra extension marker.
  if (interpretation.representedRank === null) {
    return [...idsFromNaturals, interpretation.wildCardId];
  }

  const byRank = new Map<number, number>();
  for (const entry of naturalEntries) {
    byRank.set(entry.rank, entry.cardId);
  }

  const orderedRanks = [...byRank.keys(), interpretation.representedRank].sort(
    (a, b) => a - b
  );

  return orderedRanks.map(
    (rank) => byRank.get(rank) ?? interpretation.wildCardId ?? -1
  );
}

function canonicalSequenceOrder(
  ids: number[],
  cards: SimpleCard[]
): number[] | null {
  const analysis = analyzeSequence(cards);
  if (!analysis.valid) return null;

  const idSet = new Set(ids);
  let best: number[] | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const interpretation of analysis.interpretations) {
    const orderedIds = buildOrderedIdsForSequenceInterpretation(interpretation);
    if (orderedIds.length !== ids.length) continue;
    if (orderedIds.some((id) => !idSet.has(id))) continue;
    if (new Set(orderedIds).size !== orderedIds.length) continue;

    let score = 0;
    for (let i = 0; i < orderedIds.length; i++) {
      const cardId = orderedIds[i];
      const from = ids.indexOf(cardId);
      if (from >= 0) {
        score += Math.abs(from - i);
      }
    }

    if (score < bestScore) {
      best = orderedIds;
      bestScore = score;
    }
  }

  return best;
}

function pushCanonicalSequenceReorderEvents(
  state: ValidationState,
  events: EngineEvent[],
  pileId: string
): void {
  const projected = projectPilesAfterEvents(state, events);
  const ids = idsInProjectedPile(projected, pileId);
  if (ids.length < 2) return;

  const cards = cardsFromIds(state, ids);
  const classification = classifyMeld(cards);
  if (!classification.valid || classification.type !== "sequence") return;

  const targetOrder = canonicalSequenceOrder(ids, cards);
  if (!targetOrder) return;
  if (targetOrder.every((id, idx) => id === ids[idx])) return;

  const working = [...ids];
  for (let targetIndex = 0; targetIndex < targetOrder.length; targetIndex++) {
    const desiredCardId = targetOrder[targetIndex];
    const currentIndex = working.indexOf(desiredCardId);
    if (currentIndex < 0 || currentIndex === targetIndex) continue;

    events.push({
      type: "move-cards",
      fromPileId: pileId,
      toPileId: pileId,
      cardIds: [desiredCardId],
      targetIndex,
    });

    working.splice(currentIndex, 1);
    working.splice(targetIndex, 0, desiredCardId);
  }
}

function teamHasBurraco(
  state: ValidationState,
  projected: ProjectedPiles,
  team: Team
): boolean {
  for (const pileId of meldPileIdsForTeam(team)) {
    const ids = idsInProjectedPile(projected, pileId);
    if (ids.length < 7) continue;
    const classification = classifyMeld(cardsFromIds(state, ids));
    if (classification.valid) return true;
  }
  return false;
}

function findAvailablePozzettoPile(
  projected: ProjectedPiles,
  rulesState: BurracoRulesState
): string | null {
  const assigned = new Set<string>();
  for (const value of Object.values(rulesState.pozzettoPileByTeam)) {
    if (value) assigned.add(value);
  }

  for (const pileId of POZZETTO_PILES) {
    if (assigned.has(pileId)) continue;
    if ((projected[pileId]?.size ?? 0) > 0) return pileId;
  }
  return null;
}

function scoreForTeam(
  state: ValidationState,
  projected: ProjectedPiles,
  rulesState: BurracoRulesState,
  team: Team,
  closerId: string | null
): number {
  let meldCardPoints = 0;
  let burracoBonus = 0;
  let handPenalty = 0;
  let pozzettoPenalty = 0;

  for (const pileId of meldPileIdsForTeam(team)) {
    const ids = idsInProjectedPile(projected, pileId);
    if (ids.length === 0) continue;
    const cards = cardsFromIds(state, ids);
    meldCardPoints += cards.reduce((sum, card) => sum + cardPoints(card), 0);
    if (ids.length >= 7) {
      const classification = classifyMeld(cards);
      if (classification.valid) {
        burracoBonus += classification.dirty ? 100 : 200;
      }
    }
  }

  for (const seat of teamSeats(team)) {
    const handIds = idsInProjectedPile(projected, `${seat}-hand`);
    handPenalty += cardsFromIds(state, handIds).reduce(
      (sum, card) => sum + cardPoints(card),
      0
    );
  }

  // A pozzetto still waiting for its seat counts as taken, and its cards
  // count against the team as cards in hand.
  const assignedPozzetto = rulesState.pozzettoPileByTeam[team];
  if (rulesState.pendingPozzettoPickup[team] && assignedPozzetto) {
    const pozzettoIds = idsInProjectedPile(projected, assignedPozzetto);
    pozzettoPenalty += cardsFromIds(state, pozzettoIds).reduce(
      (sum, card) => sum + cardPoints(card),
      0
    );
  } else if (!rulesState.hasTakenPozzetto[team]) {
    pozzettoPenalty += 100;
  }

  const closeBonus = closerId && teamFor(closerId) === team ? 100 : 0;

  return (
    meldCardPoints + burracoBonus + closeBonus - handPenalty - pozzettoPenalty
  );
}

/**
 * The event that ends the match once a team passes 2000, or null while it
 * goes on. Level scores are a tie, not a win.
 */
function matchEndEvent(totalScores: Record<Team, number>): EngineEvent | null {
  if (totalScores.A <= 2000 && totalScores.B <= 2000) return null;
  if (totalScores.A === totalScores.B) {
    return { type: "set-winner", winner: null, outcome: { kind: "tie" } };
  }
  const team: Team = totalScores.A > totalScores.B ? "A" : "B";
  const [a, b] = teamSeats(team);
  return {
    type: "set-winner",
    winner: `Team ${team} (${a} & ${b})`,
    outcome: { kind: "won", winners: [a, b] },
  };
}

type HandEnd = "closed" | "deck" | "stalemate";

function finishHand(
  state: ValidationState,
  rulesState: BurracoRulesState,
  events: EngineEvent[],
  closerId: string | null,
  end: HandEnd
): ValidationResult {
  const projected = projectPilesAfterEvents(state, events);

  const handScores = { A: 0, B: 0 };
  const totalScores = { A: 0, B: 0 };
  for (const team of TEAMS) {
    handScores[team] = scoreForTeam(
      state,
      projected,
      rulesState,
      team,
      closerId
    );
    totalScores[team] = rulesState.totalScores[team] + handScores[team];
  }

  const matchEnd = matchEndEvent(totalScores);
  const handNumber = rulesState.dealNumber + 1;
  const scoreParams = {
    n: handNumber,
    player: closerId ?? "-",
    a: teamLabel("A"),
    b: teamLabel("B"),
    s1: handScores.A,
    s2: handScores.B,
    t1: totalScores.A,
    t2: totalScores.B,
  };
  const result =
    end === "closed"
      ? phrase(
          "Hand {n}: {player} closed. {a} {s1}, {b} {s2}. Totals: {a} {t1}, {b} {t2}.",
          scoreParams
        )
      : end === "deck"
        ? phrase(
            "Hand {n}: the deck is down to two cards. {a} {s1}, {b} {s2}. Totals: {a} {t1}, {b} {t2}.",
            scoreParams
          )
        : phrase(
            "Hand {n}: four players in a row took the one-card discard pile. {a} {s1}, {b} {s2}. Totals: {a} {t1}, {b} {t2}.",
            scoreParams
          );

  const nextRulesState: BurracoRulesState = {
    ...rulesState,
    ...freshHandState(),
    phase: matchEnd ? "ended" : "dealing",
    hasDealt: false,
    dealNumber: rulesState.dealNumber + 1,
    dealerIndex: (rulesState.dealerIndex + 1) % PLAYERS.length,
    turnPhase: "must-draw",
    lastHandScores: handScores,
    totalScores,
    result,
    recap: trimRecap([...rulesState.recap, result]),
  };

  events.push({ type: "set-current-player", player: null });
  if (matchEnd) {
    events.push(matchEnd);
  }
  pushDerivedEvents(state, nextRulesState, events);

  return { valid: true, engineEvents: events };
}

function ensureFourPlayers(state: ValidationState): ValidationResult | null {
  const seats = state.players.map((p) => p.id);
  if (
    seats.length !== PLAYERS.length ||
    !PLAYERS.every((seat) => seats.includes(seat))
  ) {
    return {
      valid: false,
      reason: "Burraco is configured for four players: S, W, N and E.",
      engineEvents: [],
    };
  }
  return null;
}

function moveCardIdsFromIntent(intent: ClientIntent): number[] {
  if (intent.type !== "move") return [];
  return intent.cardId !== undefined ? [intent.cardId] : (intent.cardIds ?? []);
}

function createTurnRecap(
  playerId: string,
  rulesState: BurracoRulesState,
  discardedCard: SimpleCard,
  pickedPozzetto: "none" | "delayed"
): Text {
  const params = {
    player: playerId,
    card: formatCard(discardedCard.rank, discardedCard.suit),
  };
  if (rulesState.discardTakenAtTurnStart) {
    return pickedPozzetto === "none"
      ? phrase("{player} took the discard pile and discarded {card}.", params)
      : phrase(
          "{player} took the discard pile and discarded {card}, taking the pozzetto.",
          params
        );
  }
  return pickedPozzetto === "none"
    ? phrase("{player} drew from the deck and discarded {card}.", params)
    : phrase(
        "{player} drew from the deck and discarded {card}, taking the pozzetto.",
        params
      );
}

function topCardFromPile(cards: SimpleCard[]): SimpleCard | null {
  if (cards.length === 0) return null;
  return cards[cards.length - 1] ?? null;
}

function uniqueIntents(intents: ClientIntent[]): ClientIntent[] {
  const seen = new Set<string>();
  const output: ClientIntent[] = [];
  for (const intent of intents) {
    const key = JSON.stringify(intent);
    if (seen.has(key)) continue;
    seen.add(key);
    output.push(intent);
  }
  return output;
}

function generateTripleMeldCandidates(handCards: SimpleCard[]): number[][] {
  const result: number[][] = [];
  for (let i = 0; i < handCards.length; i++) {
    for (let j = i + 1; j < handCards.length; j++) {
      for (let k = j + 1; k < handCards.length; k++) {
        const cards = [handCards[i], handCards[j], handCards[k]].filter(
          (c): c is SimpleCard => Boolean(c)
        );
        const classification = classifyMeld(cards);
        if (classification.valid) {
          result.push(cards.map((c) => c.id));
        }
      }
    }
  }
  return result;
}

/**
 * Passes the turn on after a discard that leaves the hand going. A seat
 * waiting for its pozzetto picks it up once its partner has discarded.
 */
function endTurn(
  state: ValidationState,
  current: string,
  rulesState: BurracoRulesState,
  events: EngineEvent[]
): ValidationResult {
  const singleDiscardTurns = rulesState.discardTakeWasSingle
    ? rulesState.singleDiscardTurns + 1
    : 0;
  if (singleDiscardTurns >= STALEMATE_TURNS) {
    return finishHand(state, rulesState, events, null, "stalemate");
  }

  const nextRulesState: BurracoRulesState = {
    ...rulesState,
    pendingPozzettoPickup: { ...rulesState.pendingPozzettoPickup },
    turnPhase: "must-draw",
    discardTakenAtTurnStart: false,
    discardTakeWasSingle: false,
    topDiscardTakenCardId: null,
    singleDiscardTurns,
    terminalAfterDiscard: false,
  };

  const team = teamFor(current);
  const partner = partnerOf(current);
  const pozzettoPile = nextRulesState.pozzettoPileByTeam[team];
  if (nextRulesState.pendingPozzettoPickup[team] === partner && pozzettoPile) {
    const projected = projectPilesAfterEvents(state, events);
    const pozzettoIds = idsInProjectedPile(projected, pozzettoPile);
    if (pozzettoIds.length > 0) {
      events.push({
        type: "move-cards",
        fromPileId: pozzettoPile,
        toPileId: `${partner}-hand`,
        cardIds: pozzettoIds as [number, ...number[]],
      });
    }
    nextRulesState.pendingPozzettoPickup[team] = null;
  }

  events.push({ type: "set-current-player", player: nextPlayer(current) });
  pushDerivedEvents(state, nextRulesState, events);
  return { valid: true, engineEvents: events };
}

export const burracoRules: GameRuleModule = {
  evaluateForSeat(state, seat) {
    const rulesState = getRulesState(state.rulesState);
    // The total so far and what the hand would add if it ended now, counted
    // as scoreForTeam does, less closing.
    const worth = (team: Team) => {
      let total = rulesState.totalScores[team];
      for (const pileId of meldPileIdsForTeam(team)) {
        const cards = cardsOf(state, pileId);
        for (const card of cards) total += cardPoints(card);
        if (cards.length >= 7) {
          const meld = classifyMeld(cards);
          if (meld.valid) total += meld.dirty ? 100 : 200;
        }
      }
      for (const member of teamSeats(team)) {
        for (const card of cardsOf(state, `${member}-hand`)) {
          total -= cardPoints(card);
        }
      }
      if (!rulesState.hasTakenPozzetto[team]) total -= 100;
      return total;
    };
    const mine = teamFor(seat);
    const theirs: Team = mine === "A" ? "B" : "A";
    return standingFromLead(worth(mine) - worth(theirs), 300);
  },

  deriveSeatStatusForView(gameState) {
    const seatIds = gameState.players.map((player) => player.id);
    const { totalScores } = getRulesState(gameState.rulesState);
    return seatNotes(seatIds, (seatId) =>
      points(totalScores[teamFor(seatId)] ?? 0)
    );
  },

  listLegalIntentsForPlayer(
    state: ValidationState,
    playerId: string
  ): ClientIntent[] {
    const rulesState = getRulesState(state.rulesState);
    const gameId = state.gameId;
    const intents: ClientIntent[] = [];

    if (ensureFourPlayers(state)) return intents;
    if (state.winner || rulesState.phase === "ended") return intents;

    if (!rulesState.hasDealt) {
      return [{ type: "action", gameId, playerId, action: "start-game" }];
    }

    if (state.currentPlayer && state.currentPlayer !== playerId) {
      return intents;
    }

    const handPileId = `${playerId}-hand`;

    if (rulesState.turnPhase === "must-draw") {
      const deckCards = cardsInPile(state, "deck");
      const deckTop = topCardFromPile(deckCards);
      if (deckTop) {
        intents.push({
          type: "move",
          gameId,
          playerId,
          fromPileId: "deck",
          toPileId: handPileId,
          cardId: deckTop.id,
        });
      }

      const discardCards = cardsInPile(state, "discard");
      const discardTop = topCardFromPile(discardCards);
      if (discardTop) {
        intents.push({
          type: "move",
          gameId,
          playerId,
          fromPileId: "discard",
          toPileId: handPileId,
          cardId: discardTop.id,
        });
      }

      return uniqueIntents(intents).filter(
        (intent) => this.validate(state, intent).valid
      );
    }

    const handCards = cardsInPile(state, handPileId);

    for (const card of handCards) {
      intents.push({
        type: "move",
        gameId,
        playerId,
        fromPileId: handPileId,
        toPileId: "discard",
        cardId: card.id,
      });
    }

    const meldIds = meldPileIdsForTeam(teamFor(playerId));
    const firstEmptyMeld = meldIds.find(
      (pileId) => (state.piles[pileId]?.size ?? 0) === 0
    );
    if (firstEmptyMeld) {
      for (const triple of generateTripleMeldCandidates(handCards)) {
        intents.push({
          type: "move",
          gameId,
          playerId,
          fromPileId: handPileId,
          toPileId: firstEmptyMeld,
          cardIds: triple,
        });
      }
    }

    for (const card of handCards) {
      for (const pileId of meldIds) {
        if ((state.piles[pileId]?.size ?? 0) === 0) continue;
        intents.push({
          type: "move",
          gameId,
          playerId,
          fromPileId: handPileId,
          toPileId: pileId,
          cardId: card.id,
        });
      }
    }

    return uniqueIntents(intents).filter(
      (intent) => this.validate(state, intent).valid
    );
  },

  deriveDisplay(state: ValidationState) {
    const rulesState = getRulesState(state.rulesState);
    return {
      actions: EMPTY_ACTIONS,
      scoreboards: buildScoreboards(state, rulesState),
    };
  },

  validate(state: ValidationState, intent: ClientIntent): ValidationResult {
    const playerCheck = ensureFourPlayers(state);
    if (playerCheck) return playerCheck;

    const players: readonly string[] = PLAYERS;
    const current = intent.playerId;
    const team = teamFor(current);
    const rulesState = getRulesState(state.rulesState);
    const events: EngineEvent[] = [];

    if (state.winner || rulesState.phase === "ended") {
      return {
        valid: false,
        reason: phrase("The game is over."),
        engineEvents: [],
      };
    }

    if (!rulesState.hasDealt) {
      if (intent.type !== "action" || intent.action !== "start-game") {
        return {
          valid: false,
          reason: phrase("The hand hasn't started yet."),
          engineEvents: [],
        };
      }

      const deckCards = cardsInPile(state, "deck");
      if (deckCards.length + Object.keys(state.allCards).length < 108) {
        return {
          valid: false,
          reason: "Deck is not ready for dealing.",
          engineEvents: [],
        };
      }

      events.push(...gatherAllCards(state));

      for (const player of players) {
        events.push({
          type: "set-pile-visibility",
          pileId: `${player}-hand`,
          visibility: "owner",
        });
      }
      for (const pileId of POZZETTO_PILES) {
        events.push({
          type: "set-pile-visibility",
          pileId,
          visibility: "hidden",
        });
      }

      const shuffled = shuffleAllCards(state, rulesState.dealNumber, "BURRACO");
      if (shuffled.length !== 108) {
        return {
          valid: false,
          reason: `Expected 108 cards for Burraco, got ${shuffled.length}.`,
          engineEvents: [],
        };
      }

      // The first dealer is drawn from the seed, as a cut would choose
      // one; the deal then passes to the left.
      const dealerIndex =
        rulesState.dealNumber === 0
          ? stringToSeed(state.seed || "BURRACO") % players.length
          : rulesState.dealerIndex % players.length;
      const dealer = players[dealerIndex];
      const firstPlayer = nextPlayer(dealer);
      const dealOrder = [firstPlayer];
      while (dealOrder.length < players.length) {
        dealOrder.push(nextPlayer(dealOrder[dealOrder.length - 1]));
      }

      let nextIndex = 0;
      const handDeal = distributeRoundRobin(
        shuffled,
        dealOrder.map((player) => `${player}-hand`),
        11,
        nextIndex,
        "deck"
      );
      events.push(...handDeal.events);
      nextIndex = handDeal.nextIndex;

      const pozzettiDeal = distributeRoundRobin(
        shuffled,
        ["pozzetto-1", "pozzetto-2"],
        11,
        nextIndex,
        "deck"
      );
      events.push(...pozzettiDeal.events);
      nextIndex = pozzettiDeal.nextIndex;

      if (nextIndex >= shuffled.length) {
        return {
          valid: false,
          reason: "No card available to start the discard pile.",
          engineEvents: [],
        };
      }

      events.push({
        type: "move-cards",
        fromPileId: "deck",
        toPileId: "discard",
        cardIds: [shuffled[nextIndex]],
      });

      const nextRulesState: BurracoRulesState = {
        ...rulesState,
        ...freshHandState(),
        phase: "playing",
        hasDealt: true,
        dealerIndex,
        turnPhase: "must-draw",
        result: null,
      };

      events.push({ type: "set-current-player", player: firstPlayer });
      pushDerivedEvents(state, nextRulesState, events);

      return { valid: true, engineEvents: events };
    }

    if (state.currentPlayer && state.currentPlayer !== current) {
      return {
        valid: false,
        reason: phrase("It's {player}'s turn.", {
          player: seatRef(state.currentPlayer),
        }),
        engineEvents: [],
      };
    }

    const nextRulesState: BurracoRulesState = {
      ...rulesState,
      hasTakenPozzetto: { ...rulesState.hasTakenPozzetto },
      pendingPozzettoPickup: { ...rulesState.pendingPozzettoPickup },
      pozzettoPileByTeam: { ...rulesState.pozzettoPileByTeam },
      totalScores: { ...rulesState.totalScores },
      lastHandScores: { ...rulesState.lastHandScores },
      recap: [...rulesState.recap],
    };

    if (intent.type === "action") {
      return {
        valid: false,
        reason: phrase("That isn't possible right now."),
        engineEvents: [],
      };
    }

    const handPileId = `${current}-hand`;

    if (
      nextRulesState.turnPhase === "must-draw" &&
      intent.fromPileId === "deck" &&
      intent.toPileId === handPileId
    ) {
      if (intent.cardId === undefined) {
        return {
          valid: false,
          reason: phrase("Take the top card of the deck."),
          engineEvents: [],
        };
      }

      const deck = cardsInPile(state, "deck");
      if (deck.length === 0) {
        return {
          valid: false,
          reason: phrase("The deck is empty."),
          engineEvents: [],
        };
      }

      const top = topCardFromPile(deck);
      if (!top || top.id !== intent.cardId) {
        return {
          valid: false,
          reason: phrase("Take the top card of the deck."),
          engineEvents: [],
        };
      }

      events.push({
        type: "move-cards",
        fromPileId: "deck",
        toPileId: handPileId,
        cardIds: [top.id],
      });

      pushDerivedEvents(
        state,
        {
          ...nextRulesState,
          turnPhase: "meld-or-discard",
          discardTakenAtTurnStart: false,
          discardTakeWasSingle: false,
          topDiscardTakenCardId: null,
          terminalAfterDiscard: deck.length === 3,
        },
        events
      );
      return { valid: true, engineEvents: events };
    }

    if (
      nextRulesState.turnPhase === "must-draw" &&
      intent.fromPileId === "discard" &&
      intent.toPileId === handPileId
    ) {
      if (intent.cardId === undefined) {
        return {
          valid: false,
          reason: phrase(
            "Take the top card of the discard pile: the whole pile comes with it."
          ),
          engineEvents: [],
        };
      }

      const discard = cardsInPile(state, "discard");
      if (discard.length === 0) {
        return {
          valid: false,
          reason: phrase("The discard pile is empty."),
          engineEvents: [],
        };
      }

      const top = topCardFromPile(discard);
      if (!top || top.id !== intent.cardId) {
        return {
          valid: false,
          reason: phrase(
            "Take the top card of the discard pile: the whole pile comes with it."
          ),
          engineEvents: [],
        };
      }

      events.push({
        type: "move-cards",
        fromPileId: "discard",
        toPileId: handPileId,
        cardIds: discard.map((c) => c.id) as [number, ...number[]],
      });

      pushDerivedEvents(
        state,
        {
          ...nextRulesState,
          turnPhase: "meld-or-discard",
          discardTakenAtTurnStart: true,
          discardTakeWasSingle: discard.length === 1,
          topDiscardTakenCardId: top.id,
          terminalAfterDiscard: false,
        },
        events
      );
      return { valid: true, engineEvents: events };
    }

    if (nextRulesState.turnPhase !== "meld-or-discard") {
      return {
        valid: false,
        reason: phrase(
          "Draw first: take the top card of the deck or the whole discard pile."
        ),
        engineEvents: [],
      };
    }

    const moveIds = moveCardIdsFromIntent(intent);
    if (moveIds.length === 0) {
      return {
        valid: false,
        reason: phrase("Choose a card first."),
        engineEvents: [],
      };
    }

    if (
      intent.fromPileId === intent.toPileId &&
      isTeamMeldPile(intent.toPileId, team)
    ) {
      if (moveIds.length !== 1) {
        return {
          valid: false,
          reason: phrase("Rearrange a meld one card at a time."),
          engineEvents: [],
        };
      }

      const targetIndex =
        "targetIndex" in intent ? intent.targetIndex : undefined;
      if (typeof targetIndex !== "number") {
        return {
          valid: false,
          reason: phrase("Drop the card where it should go in the meld."),
          engineEvents: [],
        };
      }

      const beforeCards = cardsInPile(state, intent.toPileId);
      const beforeClass = classifyMeld(beforeCards);
      if (!beforeClass.valid || !beforeClass.type) {
        return {
          valid: false,
          reason: phrase("This meld can't be rearranged."),
          engineEvents: [],
        };
      }

      events.push({
        type: "move-cards",
        fromPileId: intent.fromPileId,
        toPileId: intent.toPileId,
        cardIds: moveIds as [number, ...number[]],
        targetIndex,
      });

      const projected = projectPilesAfterEvents(state, events);
      const reorderedIds = idsInProjectedPile(projected, intent.toPileId);
      const reorderedCards = cardsFromIds(state, reorderedIds);
      const afterClass = classifyMeld(reorderedCards);
      if (!afterClass.valid || afterClass.type !== beforeClass.type) {
        return {
          valid: false,
          reason: phrase("That order would break the meld."),
          engineEvents: [],
        };
      }

      if (afterClass.type === "sequence") {
        pushCanonicalSequenceReorderEvents(state, events, intent.toPileId);
      }

      pushDerivedEvents(state, nextRulesState, events);
      return { valid: true, engineEvents: events };
    }

    if (
      intent.fromPileId === handPileId &&
      isTeamMeldPile(intent.toPileId, team)
    ) {
      const targetBefore = cardsInPile(state, intent.toPileId);
      const movingCards = cardsFromIds(state, moveIds);
      if (targetBefore.length === 0 && movingCards.length < 3) {
        return {
          valid: false,
          reason: phrase("A new meld needs at least 3 cards."),
          engineEvents: [],
        };
      }

      const combined = [...targetBefore, ...movingCards];
      const combinedClass = classifyMeld(combined);
      if (!combinedClass.valid || !combinedClass.type) {
        return {
          valid: false,
          reason: phrase(
            "Those cards don't make a set (same rank) or a run (same suit, in order)."
          ),
          engineEvents: [],
        };
      }

      if (targetBefore.length > 0) {
        const beforeClass = classifyMeld(targetBefore);
        if (!beforeClass.valid || beforeClass.type !== combinedClass.type) {
          return {
            valid: false,
            reason: phrase("A set stays a set, and a run stays a run."),
            engineEvents: [],
          };
        }

        if (
          beforeClass.type === "sequence" &&
          combinedClass.type === "sequence"
        ) {
          const extensionIssue = validateSequenceExtension(
            targetBefore,
            combined,
            movingCards
          );
          if (extensionIssue) {
            return {
              valid: false,
              reason: extensionIssue,
              engineEvents: [],
            };
          }
        }
      }

      if (combinedClass.type === "set" && combinedClass.setRank) {
        for (const pileId of meldPileIdsForTeam(team)) {
          if (pileId === intent.toPileId) continue;
          const existingIds =
            state.piles[pileId]?.cards?.map((c) => c.id) ?? [];
          if (existingIds.length < 3) continue;
          const existingClass = classifyMeld(cardsFromIds(state, existingIds));
          if (
            existingClass.valid &&
            existingClass.type === "set" &&
            existingClass.setRank === combinedClass.setRank
          ) {
            return {
              valid: false,
              reason: phrase(
                "Your team already has a set of {rank}s on the table.",
                {
                  rank: combinedClass.setRank,
                }
              ),
              engineEvents: [],
            };
          }
        }
      }

      events.push({
        type: "move-cards",
        fromPileId: handPileId,
        toPileId: intent.toPileId,
        cardIds: moveIds as [number, ...number[]],
      });

      let pickedPozzetto: "none" | "direct" = "none";
      let projected = projectPilesAfterEvents(state, events);
      const handAfterMeld = projected[handPileId]?.size ?? 0;
      if (handAfterMeld === 0 && !nextRulesState.hasTakenPozzetto[team]) {
        const pozzettoPile = findAvailablePozzettoPile(
          projected,
          nextRulesState
        );
        if (!pozzettoPile) {
          return {
            valid: false,
            reason: phrase("No pozzetto is left to take."),
            engineEvents: [],
          };
        }

        const pozzettoIds = idsInProjectedPile(projected, pozzettoPile);
        if (pozzettoIds.length === 0) {
          return {
            valid: false,
            reason: phrase("No pozzetto is left to take."),
            engineEvents: [],
          };
        }

        events.push({
          type: "move-cards",
          fromPileId: pozzettoPile,
          toPileId: handPileId,
          cardIds: pozzettoIds as [number, ...number[]],
        });

        nextRulesState.hasTakenPozzetto[team] = true;
        nextRulesState.pozzettoPileByTeam[team] = pozzettoPile;
        pickedPozzetto = "direct";

        projected = projectPilesAfterEvents(state, events);
      }

      // A single card taken from the discard pile may not go back this turn,
      // so it can't be the only card left to discard.
      const keptOnly = idsInProjectedPile(projected, handPileId);
      if (
        keptOnly.length === 1 &&
        nextRulesState.discardTakeWasSingle &&
        keptOnly[0] === nextRulesState.topDiscardTakenCardId
      ) {
        return {
          valid: false,
          reason: phrase(
            "Keep another card besides the one you took from the discard pile, to discard."
          ),
          engineEvents: [],
        };
      }

      // Closing needs a burraco and a last card, not wild, to discard. Once
      // the pozzetto is taken a meld must keep such a card or two cards, or
      // the seat could neither meld nor discard and the game would stop.
      if (rulesState.hasTakenPozzetto[team]) {
        const left = idsInProjectedPile(projected, handPileId);
        const lastCard = left.length === 1 ? state.allCards[left[0]] : null;
        const canClose =
          !!lastCard &&
          !isWild({
            id: lastCard.id,
            rank: lastCard.rank,
            suit: lastCard.suit,
          }) &&
          teamHasBurraco(state, projected, team);
        if (left.length < 2 && !canClose) {
          return {
            valid: false,
            reason: phrase(
              "Keep two cards in hand until you can close: a team burraco on the table and a last card that isn't wild."
            ),
            engineEvents: [],
          };
        }
      }

      if (pickedPozzetto === "direct") {
        nextRulesState.recap = trimRecap([
          ...nextRulesState.recap,
          phrase("{player} melded every card and took the pozzetto.", {
            player: current,
          }),
        ]);
      }

      if (combinedClass.type === "sequence") {
        pushCanonicalSequenceReorderEvents(state, events, intent.toPileId);
      }

      pushDerivedEvents(state, nextRulesState, events);
      return { valid: true, engineEvents: events };
    }

    if (
      intent.fromPileId === handPileId &&
      intent.toPileId === "discard" &&
      moveIds.length === 1
    ) {
      const discardCardId = moveIds[0];
      const discardCard = state.allCards[discardCardId];
      if (!discardCard) {
        return {
          valid: false,
          reason: "Unknown discard card.",
          engineEvents: [],
        };
      }

      if (
        nextRulesState.discardTakenAtTurnStart &&
        nextRulesState.discardTakeWasSingle &&
        nextRulesState.topDiscardTakenCardId === discardCardId
      ) {
        return {
          valid: false,
          reason: phrase(
            "You took that single card from the discard pile: discard a different card."
          ),
          engineEvents: [],
        };
      }

      events.push({
        type: "move-cards",
        fromPileId: handPileId,
        toPileId: "discard",
        cardIds: [discardCardId],
      });

      const projected = projectPilesAfterEvents(state, events);
      const handAfterDiscard = projected[handPileId]?.size ?? 0;
      const discarded: SimpleCard = {
        id: discardCard.id,
        rank: discardCard.rank,
        suit: discardCard.suit,
      };
      const withRecap = (picked: "none" | "delayed"): BurracoRulesState => ({
        ...nextRulesState,
        recap: trimRecap([
          ...nextRulesState.recap,
          createTurnRecap(current, rulesState, discarded, picked),
        ]),
      });

      if (handAfterDiscard === 0) {
        if (!nextRulesState.hasTakenPozzetto[team]) {
          const pozzettoPile = findAvailablePozzettoPile(
            projected,
            nextRulesState
          );
          if (!pozzettoPile) {
            return {
              valid: false,
              reason: phrase("No pozzetto is left to take."),
              engineEvents: [],
            };
          }

          nextRulesState.hasTakenPozzetto[team] = true;
          nextRulesState.pendingPozzettoPickup[team] = current;
          nextRulesState.pozzettoPileByTeam[team] = pozzettoPile;

          // The third-last card was drawn: the hand ends at this discard,
          // with the pozzetto still waiting (scored as such).
          if (nextRulesState.terminalAfterDiscard) {
            return finishHand(state, withRecap("none"), events, null, "deck");
          }
          return endTurn(state, current, withRecap("delayed"), events);
        }

        if (isWild(discarded)) {
          return {
            valid: false,
            reason: phrase("You can't close by discarding a wild card."),
            engineEvents: [],
          };
        }

        if (!teamHasBurraco(state, projected, team)) {
          return {
            valid: false,
            reason: phrase(
              "To close, your team needs at least one burraco (a meld of 7 or more cards)."
            ),
            engineEvents: [],
          };
        }

        return finishHand(state, withRecap("none"), events, current, "closed");
      }

      if (nextRulesState.terminalAfterDiscard) {
        return finishHand(state, withRecap("none"), events, null, "deck");
      }

      return endTurn(state, current, withRecap("none"), events);
    }

    if (intent.fromPileId === "deck") {
      return {
        valid: false,
        reason: phrase("You have already drawn this turn."),
        engineEvents: [],
      };
    }

    if (intent.fromPileId === "discard") {
      return {
        valid: false,
        reason: phrase("You have already drawn this turn."),
        engineEvents: [],
      };
    }

    return {
      valid: false,
      reason: phrase("That isn't possible right now."),
      engineEvents: [],
    };
  },
};

export const burracoPlugin: GamePlugin = {
  id: "burraco",
  ruleModule: burracoRules,
  validationHints: {
    sharedPileIds: ["deck", "discard", ...POZZETTO_PILES],
    isPileAlwaysVisibleToRules: (pileId) => pileId.endsWith("-hand"),
  } satisfies ValidationHints,
};

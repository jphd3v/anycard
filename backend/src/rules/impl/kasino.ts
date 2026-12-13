import type { GameRuleModule, GamePlugin } from "../interface.js";
import type { ValidationState } from "../../validation-state.js";
import type {
  ClientIntent,
  GameState,
  Scoreboard,
} from "../../../../shared/schemas.js";
import type {
  ValidationResult,
  EngineEvent,
} from "../../../../shared/validation.js";
import { getSuitSymbol } from "../../util/card-notation.js";
import { projectPilesAfterEvents, type ProjectedPiles } from "../util/piles.js";
import {
  gatherAllCards,
  shuffleAllCards,
  distributeRoundRobin,
} from "../util/dealing.js";
import { points, seatNotes } from "../util/seat-status.js";
import {
  phrase,
  seatRef,
  seatText,
  type Text,
} from "../../../../shared/phrase.js";
import { cardsOf, standingFromLead } from "../util/standing.js";
import {
  READY_ACTION,
  emptyReady,
  readyGrid,
  pressReady,
} from "../util/ready.js";

/**
 * Kasino (Finnish Casino) Rules Implementation.
 *
 * Rules based on https://www.pagat.com/fishing/nordic_casino.html#finland
 * - 2 players.
 * - Aces: 1 on table, 14 from hand.
 * - 2 of Spades (Small Kasino): 2 on table, 15 from hand.
 * - 10 of Diamonds (Big Kasino): 10 on table, 16 from hand.
 * - Captures are NOT mandatory, and the player picks the table cards taken.
 * - Immediate points for Aces (1), 2 of Spades (1), 10 of Diamonds (2).
 * - End of hand points: Most cards (1), Most spades (2).
 * - Mökki (Sweep): 1 point; each player's mökki cancels one of the other's.
 * - No points for Mökki once a player has 10+ points or in the last deal.
 * - Game ends at 16 points.
 */

interface KasinoRulesState {
  hasDealt?: boolean;
  dealNumber: number;
  phase: "dealing" | "playing" | "review" | "ended";
  roundNumber: number;
  players: string[];
  lastCapturer: string | null;
  sweeps: Record<string, number>;
  scores: Record<string, number>;
  handPoints: Record<string, number>;
  isLastDeal: boolean;
  result: Text | null;
  // Seats that have looked over the hand's score (review phase).
  ready?: Record<string, boolean>;
  pending?: PendingCapture;
}

function finishHand(
  rulesState: KasinoRulesState,
  projected: ProjectedPiles,
  engineEvents: EngineEvent[]
) {
  const seats = rulesState.players;
  const { handStats } = calculateFullStats(projected, rulesState);
  for (const p of seats) rulesState.scores[p] += handStats[p].points;
  const [first, second] = seats;
  // The result stays in rulesState for the game log, naming seats by id so
  // that saved games replay to the same state.
  rulesState.result = phrase(
    "Hand {hand} result: {p1} {s1} (total {t1}), {p2} {s2} (total {t2}).",
    {
      hand: rulesState.dealNumber,
      p1: first,
      s1: pointsText(handStats[first].points),
      t1: rulesState.scores[first],
      p2: second,
      s2: pointsText(handStats[second].points),
      t2: rulesState.scores[second],
    }
  );
  const finalWinner = checkVictory(
    rulesState.scores,
    rulesState.handPoints,
    handStats
  );
  if (finalWinner) {
    engineEvents.push({ type: "set-winner", winner: finalWinner });
    rulesState.phase = "ended";
  } else {
    rulesState.hasDealt = false;
    rulesState.dealNumber += 1;
    rulesState.phase = "dealing";
  }
}

const RANK_VALUE: Record<string, number> = {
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
  J: 11,
  Q: 12,
  K: 13,
};

/**
 * The shared place a card is played to when it captures. It holds the card
 * and what it takes only while they pass through to the player's won pile.
 */
const CAPTURE_PILE = "capture";

function getCardTableValue(rank: string): number {
  return RANK_VALUE[rank] || 0;
}

function getCardHandValue(rank: string, suit: string): number {
  if (rank === "A") return 14;
  if (rank === "2" && suit === "spades") return 15;
  if (rank === "10" && suit === "diamonds") return 16;
  return RANK_VALUE[rank] || 0;
}

function getOtherPlayer(current: string, players: string[]): string {
  const idx = players.indexOf(current);
  if (idx === -1) return players[0];
  return players[(idx + 1) % players.length];
}

function generateGroupsToTarget(
  cards: { id: number; value: number }[],
  target: number
): number[][] {
  const results: number[][] = [];
  const seen = new Set<string>();

  function backtrack(start: number, sum: number, subset: number[]) {
    if (sum === target) {
      const key = subset
        .slice()
        .sort((a, b) => a - b)
        .join("-");
      if (!seen.has(key)) {
        results.push([...subset]);
        seen.add(key);
      }
      return;
    }
    if (sum > target) return;

    for (let i = start; i < cards.length; i++) {
      const card = cards[i];
      if (sum + card.value > target) continue;
      subset.push(card.id);
      backtrack(i + 1, sum + card.value, subset);
      subset.pop();
    }
  }

  backtrack(0, 0, []);
  return results;
}

function calculateCaptures(
  playedCard: { rank: string; suit: string },
  tableCards: { id: number; rank: string; suit: string }[]
): number[] {
  const target = getCardHandValue(playedCard.rank, playedCard.suit);
  const cards = tableCards.map((c) => ({
    id: c.id,
    value: getCardTableValue(c.rank),
  }));
  const captureWeight = (c: { rank: string; suit: string }) =>
    (c.rank === "A" ? 3 : 0) +
    (c.rank === "10" && c.suit === "diamonds" ? 2 : 0) +
    (c.rank === "2" && c.suit === "spades" ? 2 : 0) +
    (c.suit === "spades" ? 1 : 0);
  const weight = tableCards.map(captureWeight);
  const position = new Map(tableCards.map((c, i) => [c.id, i]));
  const bit = (i: number) => 1n << BigInt(i);
  const groups = generateGroupsToTarget(cards, target).map((ids) => {
    const at = ids.map((id) => position.get(id)!);
    return {
      ids,
      mask: at.reduce((mask, i) => mask | bit(i), 0n),
      weight: at.reduce((sum, i) => sum + weight[i], 0),
      lowest: Math.min(...at),
    };
  });
  const byLowest = new Map<number, typeof groups>();
  for (const group of groups) {
    byLowest.set(group.lowest, [...(byLowest.get(group.lowest) ?? []), group]);
  }

  // A capture is better with more cards, then with more weight. The capture
  // taken is the first one with the best key when groups are added in the
  // order they are listed; the best key itself comes from a memoised search
  // over the cards left, which any order of groups reaches. Trying every
  // order of groups instead took minutes on a crowded table.
  type Key = { count: number; weight: number };
  const memo = new Map<bigint, Key>();
  function bestFrom(free: bigint): Key {
    if (free === 0n) return { count: 0, weight: 0 };
    const known = memo.get(free);
    if (known) return known;
    let low = 0;
    while (!(free & bit(low))) low += 1;
    let best = bestFrom(free & ~bit(low));
    for (const group of byLowest.get(low) ?? []) {
      if ((group.mask & free) !== group.mask) continue;
      const rest = bestFrom(free & ~group.mask);
      const count = rest.count + group.ids.length;
      const total = rest.weight + group.weight;
      if (count > best.count || (count === best.count && total > best.weight))
        best = { count, weight: total };
    }
    memo.set(free, best);
    return best;
  }

  const all = bit(cards.length) - 1n;
  const goal = bestFrom(all);
  function firstReaching(
    from: number,
    free: bigint,
    captured: number[],
    count: number,
    total: number
  ): number[] | null {
    if (count === goal.count && total === goal.weight) return captured;
    const left = bestFrom(free);
    if (
      count + left.count < goal.count ||
      (count + left.count === goal.count && total + left.weight < goal.weight)
    )
      return null;
    for (let i = from; i < groups.length; i += 1) {
      const group = groups[i];
      if ((group.mask & free) !== group.mask) continue;
      const found = firstReaching(
        i + 1,
        free & ~group.mask,
        [...captured, ...group.ids],
        count + group.ids.length,
        total + group.weight
      );
      if (found) return found;
    }
    return null;
  }

  return firstReaching(0, all, [], 0, 0) ?? [];
}

type SimpleCard = { id: number; rank: string; suit: string };

/** Every set of table cards adding up to the played card's value. */
function captureGroups(
  playedCard: { rank: string; suit: string },
  tableCards: SimpleCard[]
): number[][] {
  return generateGroupsToTarget(
    tableCards.map((c) => ({ id: c.id, value: getCardTableValue(c.rank) })),
    getCardHandValue(playedCard.rank, playedCard.suit)
  );
}

/**
 * Whether separate groups can hold every one of `cards`: groups of those
 * cards alone when `exact` (a capture as it stands), or groups that may
 * still need more table cards (a capture still being picked).
 */
function coveredByGroups(
  cards: number[],
  groups: number[][],
  exact: boolean
): boolean {
  const wanted = new Set(cards);
  const usable = exact
    ? groups.filter((group) => group.every((id) => wanted.has(id)))
    : groups;
  function cover(left: number[], used: Set<number>): boolean {
    if (left.length === 0) return true;
    const [first] = left;
    return usable.some(
      (group) =>
        group.includes(first) &&
        group.every((id) => !used.has(id)) &&
        cover(
          left.filter((id) => !group.includes(id)),
          new Set([...used, ...group])
        )
    );
  }
  return cover(cards, new Set());
}

/**
 * A card on the capture place that can take more than one set of table
 * cards, while its player picks the table cards it takes (Pagat: captures
 * are not compulsory, so the player may leave sets behind).
 */
interface PendingCapture {
  cardId: number;
  pickedCardIds: number[];
}

const TAKE_ACTION = "take";

/** The groups the pending card could take from the table it was played to. */
function pendingGroups(
  allCards: Record<number, SimpleCard>,
  tableIds: number[],
  pending: PendingCapture
): number[][] {
  return captureGroups(
    allCards[pending.cardId],
    [...tableIds, ...pending.pickedCardIds].map((id) => allCards[id])
  );
}

/** Scores the points a card gives the moment it is captured. */
function addCapturePoints(
  rulesState: KasinoRulesState,
  playerId: string,
  card: { rank: string; suit: string }
): void {
  let points = 0;
  if (card.rank === "A") points = 1;
  if (card.rank === "10" && card.suit === "diamonds") points = 2;
  if (card.rank === "2" && card.suit === "spades") points = 1;
  if (points > 0) {
    rulesState.handPoints[playerId] =
      (rulesState.handPoints[playerId] || 0) + points;
  }
}

function dealCards(
  state: ValidationState,
  rulesState: KasinoRulesState
): EngineEvent[] {
  const deck = state.piles["deck"];
  if (!deck || !deck.cards) throw new Error("No deck");

  const players = rulesState.players;
  const events: EngineEvent[] = [];

  if (deck.size === 0) return [];

  const cardIds = deck.cards.map((c) => c.id);
  let cardIdx = 0;

  // Deal to players (4 each)
  for (let i = 0; i < 4; i++) {
    for (const pid of players) {
      if (cardIdx < cardIds.length) {
        events.push({
          type: "move-cards",
          fromPileId: "deck",
          toPileId: `${pid}-hand`,
          cardIds: [cardIds[cardIdx]],
        });
        cardIdx++;
      }
    }
  }

  // Deal to table (only if first deal of the hand)
  if (rulesState.roundNumber === 1) {
    for (let i = 0; i < 4; i++) {
      if (cardIdx < cardIds.length) {
        events.push({
          type: "move-cards",
          fromPileId: "deck",
          toPileId: "table",
          cardIds: [cardIds[cardIdx]],
        });
        cardIdx++;
      }
    }
  }

  // Check if this is the last deal of the deck
  if (cardIdx >= cardIds.length) {
    rulesState.isLastDeal = true;
  }

  return events;
}

function projectGamePiles(gameState: GameState): ProjectedPiles {
  return Object.fromEntries(
    Object.entries(gameState.piles).map(([id, pile]) => [
      id,
      {
        size: pile.cardIds.length,
        cards: pile.cardIds.flatMap((cardId) => gameState.cards[cardId] ?? []),
      },
    ])
  );
}

function buildScoreboard(
  projectedPiles: ProjectedPiles,
  rulesState: KasinoRulesState
): Scoreboard {
  const { totalPoints, handStats } = calculateFullStats(
    projectedPiles,
    rulesState
  );
  const players = rulesState.players;
  const cells: Scoreboard["cells"] = [
    { row: 0, col: 0, text: phrase("Player"), role: "header" },
    { row: 0, col: 1, text: phrase("Cards"), role: "header", align: "right" },
    {
      row: 0,
      col: 2,
      text: getSuitSymbol("spades"),
      role: "header",
      align: "right",
    },
    { row: 0, col: 3, text: phrase("Mökki"), role: "header", align: "right" },
    {
      row: 0,
      col: 4,
      text: phrase("Hand pts"),
      role: "header",
      align: "right",
    },
    {
      row: 0,
      col: 5,
      text: phrase("Total"),
      role: "header",
      align: "right",
    },
  ];

  players.forEach((pid, idx) => {
    const stats = handStats[pid];
    cells.push(
      { row: idx + 1, col: 0, text: seatText(pid) },
      { row: idx + 1, col: 1, text: String(stats.cards), align: "right" },
      { row: idx + 1, col: 2, text: String(stats.spades), align: "right" },
      {
        row: idx + 1,
        col: 3,
        text: String(rulesState.sweeps[pid] || 0),
        align: "right",
      },
      { row: idx + 1, col: 4, text: String(stats.points), align: "right" },
      {
        row: idx + 1,
        col: 5,
        text: String(totalPoints[pid]),
        align: "right",
        role: "total",
      }
    );
  });

  return {
    id: "kasino-score",
    title: phrase("Kasino score"),
    rows: players.length + 1,
    cols: 6,
    cells,
  };
}

function calculateFullStats(
  projectedPiles: ProjectedPiles,
  rulesState: KasinoRulesState
) {
  const players = rulesState.players;

  // 1. Calculate Hand Stats (what happened in this deal)
  const handStats: Record<
    string,
    {
      cards: number;
      spades: number;
      points: number; // Combined points for this hand
    }
  > = {};

  let maxCards = 0;
  let maxSpades = 0;

  players.forEach((pid) => {
    const wonPile = projectedPiles[`${pid}-won`];
    const wonCards = wonPile?.cards || [];
    const cards = wonCards.length;
    const spades = wonCards.filter((c) => c.suit === "spades").length;

    handStats[pid] = { cards, spades, points: rulesState.handPoints[pid] || 0 };
    maxCards = Math.max(maxCards, cards);
    maxSpades = Math.max(maxSpades, spades);
  });

  // 2. Add end-of-hand bonuses (Majority cards/spades and sweeps)
  const isHandEnded =
    rulesState.phase === "ended" || rulesState.phase === "review";
  const totalPoints: Record<string, number> = {};

  // While every player has a mökki left, each loses one: only the excess over
  // the fewest scores.
  const cancelledSweeps = Math.min(
    ...players.map((p) => rulesState.sweeps[p] || 0)
  );

  players.forEach((pid) => {
    let handBonus = 0;
    if (isHandEnded) {
      // Majority Cards (1pt)
      const playersWithMaxCards = players.filter(
        (p) => handStats[p].cards === maxCards
      );
      if (playersWithMaxCards.length === 1 && playersWithMaxCards[0] === pid)
        handBonus += 1;

      // Majority Spades (2pts)
      const playersWithMaxSpades = players.filter(
        (p) => handStats[p].spades === maxSpades
      );
      if (playersWithMaxSpades.length === 1 && playersWithMaxSpades[0] === pid)
        handBonus += 2;

      handBonus += (rulesState.sweeps[pid] || 0) - cancelledSweeps;
    }

    handStats[pid].points += handBonus;
    totalPoints[pid] = (rulesState.scores[pid] || 0) + handStats[pid].points;
  });

  return { totalPoints, handStats };
}

function pointsText(n: number): Text {
  return n === 1 ? phrase("{n} point", { n }) : phrase("{n} points", { n });
}

/**
 * The player who has won: the one with the highest score once anyone
 * reaches 16. Level leaders are split, as Pagat's Finnish rules say, by the
 * hand's Ace and Kasino points, then spades, then cards; leaders level on all
 * of those play on (another hand if the hand is over).
 */
function checkVictory(
  totalPoints: Record<string, number>,
  handPoints: Record<string, number>,
  handStats?: Record<string, { cards: number; spades: number }>
): string | null {
  const TARGET = 16;
  const best = Math.max(...Object.values(totalPoints));
  if (best < TARGET) return null;
  let leaders = Object.keys(totalPoints).filter(
    (pid) => totalPoints[pid] === best
  );
  const counts: ((pid: string) => number)[] = handStats
    ? [
        (pid) => handPoints[pid] || 0,
        (pid) => handStats[pid].spades,
        (pid) => handStats[pid].cards,
      ]
    : [];
  for (const count of counts) {
    if (leaders.length === 1) break;
    const most = Math.max(...leaders.map(count));
    leaders = leaders.filter((pid) => count(pid) === most);
  }
  return leaders.length === 1 ? leaders[0] : null;
}

/**
 * The played card, already on the capture place, takes `capturedIds` (some
 * of them may already be there too); all go to the player's won pile.
 */
function takeCards(
  state: ValidationState,
  playerId: string,
  playedId: number,
  capturedIds: number[],
  engineEvents: EngineEvent[],
  rulesState: KasinoRulesState
): ValidationResult {
  const before = projectPilesAfterEvents(state, engineEvents);
  const onTable = before["table"]?.cardIds ?? [];
  const stillOnTable = capturedIds.filter((id) => onTable.includes(id));
  if (stillOnTable.length > 0) {
    engineEvents.push({
      type: "move-cards",
      fromPileId: "table",
      toPileId: CAPTURE_PILE,
      cardIds: stillOnTable as [number, ...number[]],
    });
  }
  engineEvents.push({
    type: "move-cards",
    fromPileId: CAPTURE_PILE,
    toPileId: `${playerId}-won`,
    cardIds: [playedId, ...capturedIds],
  });
  delete rulesState.pending;
  rulesState.lastCapturer = playerId;
  for (const id of [playedId, ...capturedIds]) {
    addCapturePoints(rulesState, playerId, state.allCards[id]);
  }

  const sweepsAllowed = rulesState.players.every(
    (pid) =>
      (rulesState.scores[pid] || 0) + (rulesState.handPoints[pid] || 0) < 10
  );
  if (
    onTable.length === stillOnTable.length &&
    !rulesState.isLastDeal &&
    sweepsAllowed
  ) {
    rulesState.sweeps[playerId] = (rulesState.sweeps[playerId] || 0) + 1;
    engineEvents.push({
      type: "announce",
      text: phrase("Mökki for {player}!", { player: seatRef(playerId) }),
      anchor: { type: "pile", pileId: "table" },
    });
  }
  return finishTurn(state, playerId, engineEvents, rulesState);
}

/**
 * After a card is played and anything it takes is taken: the next player,
 * a further deal, or the hand's end, when the last capturer takes what is
 * left on the table.
 */
function finishTurn(
  state: ValidationState,
  playerId: string,
  engineEvents: EngineEvent[],
  rulesState: KasinoRulesState
): ValidationResult {
  const afterPlay = projectPilesAfterEvents(state, engineEvents);
  const nextPlayer = getOtherPlayer(playerId, rulesState.players);
  const handsEmpty = rulesState.players.every(
    (p) => (afterPlay[`${p}-hand`]?.size ?? 0) === 0
  );

  if (handsEmpty) {
    const deck = state.piles["deck"];
    if (deck && deck.size > 0) {
      rulesState.roundNumber += 1;
      engineEvents.push(...dealCards(state, rulesState));
      engineEvents.push({ type: "set-current-player", player: nextPlayer });
    } else {
      rulesState.phase = "ended";
      const remaining = afterPlay["table"]?.cards ?? [];
      const capturer = rulesState.lastCapturer;
      if (capturer && remaining.length > 0) {
        engineEvents.push({
          type: "move-cards",
          fromPileId: "table",
          toPileId: `${capturer}-won`,
          cardIds: remaining.map((c) => c.id) as [number, ...number[]],
        });
        for (const card of remaining) {
          addCapturePoints(rulesState, capturer, card);
        }
      }
      engineEvents.push({ type: "set-current-player", player: null });
    }
  } else {
    engineEvents.push({ type: "set-current-player", player: nextPlayer });
  }

  const projected = projectPilesAfterEvents(state, engineEvents);
  const { totalPoints, handStats } = calculateFullStats(projected, rulesState);
  const winner = checkVictory(totalPoints, rulesState.handPoints, handStats);

  if (winner) {
    rulesState.phase = "ended";
    engineEvents.push({ type: "set-winner", winner });
    engineEvents.push({ type: "set-current-player", player: null });
  } else if (rulesState.phase === "ended") {
    for (const p of rulesState.players) {
      const stats = handStats[p];
      engineEvents.push({
        type: "announce",
        text: phrase("{player}: {points} · Cards {cards} · Spades {spades}", {
          player: seatRef(p),
          points: pointsText(stats.points),
          cards: stats.cards,
          spades: stats.spades,
        }),
        announceKind: "score",
        anchor: { type: "pile", pileId: `${p}-won` },
      });
    }
    finishHand(rulesState, projected, engineEvents);
    engineEvents.push({ type: "set-current-player", player: null });
  }

  engineEvents.push({ type: "set-rules-state", rulesState });
  return { valid: true, engineEvents };
}

/**
 * A bot's next step in picking a capture: the table cards of the best
 * capture (most cards, then most points and spades), then Take.
 */
function bestCaptureStep(
  world: GameState,
  intents: ClientIntent[]
): ClientIntent | null {
  const pending = (world.rulesState as Partial<KasinoRulesState> | undefined)
    ?.pending;
  if (!pending) return null;
  const card = (id: number) => world.cards[id];
  const table = (world.piles["table"]?.cardIds ?? []).map(card);
  const best = calculateCaptures(card(pending.cardId), [
    ...table,
    ...pending.pickedCardIds.map(card),
  ]);
  const next = pending.pickedCardIds.every((id) => best.includes(id))
    ? best.find((id) => !pending.pickedCardIds.includes(id))
    : undefined;
  return (
    intents.find(
      (intent) => intent.type === "move" && intent.cardId === next
    ) ??
    intents.find(
      (intent) => intent.type === "action" && intent.action === TAKE_ACTION
    ) ??
    intents[0] ??
    null
  );
}

export const kasinoRules: GameRuleModule = {
  evaluateForSeat(state, seat) {
    const rulesState = (state.rulesState ?? {}) as Partial<KasinoRulesState>;
    // Points so far, and a share of the majority bonuses the hand's end
    // gives for most cards (1) and most spades (2).
    const worth = (pid: string) => {
      const won = cardsOf(state, `${pid}-won`);
      return (
        (rulesState.scores?.[pid] ?? 0) +
        (rulesState.handPoints?.[pid] ?? 0) +
        (rulesState.sweeps?.[pid] ?? 0) +
        won.length / 27 +
        (2 * won.filter((card) => card.suit === "spades").length) / 7
      );
    };
    const others = state.players
      .map((player) => player.id)
      .filter((pid) => pid !== seat);
    const best = Math.max(...others.map(worth));
    return standingFromLead(worth(seat) - best, 4);
  },

  deriveSeatStatusForView(gameState) {
    const seatIds = gameState.players.map((player) => player.id);
    const rulesState: KasinoRulesState = {
      dealNumber: 0,
      phase: "dealing",
      roundNumber: 1,
      players: seatIds,
      lastCapturer: null,
      sweeps: {},
      scores: {},
      handPoints: {},
      isLastDeal: false,
      result: null,
      ...(gameState.rulesState as Partial<KasinoRulesState> | undefined),
    };
    const { totalPoints } = calculateFullStats(
      projectGamePiles(gameState),
      rulesState
    );
    return seatNotes(seatIds, (seatId) => points(totalPoints[seatId] ?? 0));
  },

  deriveTurnPromptForView(gameState) {
    const rulesState = gameState.rulesState as
      Partial<KasinoRulesState> | undefined;
    if (rulesState?.pending) return phrase("pick the cards your card takes");
    return rulesState?.phase === "review"
      ? phrase("hand {n} is over, press Ready to go on", {
          n: rulesState.dealNumber ?? 1,
        })
      : null;
  },

  playoutIntent(state, _seat, intents) {
    return bestCaptureStep(state, intents);
  },

  botIntent(world, _seat, intents) {
    return bestCaptureStep(world, intents);
  },

  listLegalIntentsForPlayer(
    state: ValidationState,
    playerId: string
  ): ClientIntent[] {
    const intents: ClientIntent[] = [];
    const rawRulesState = (state.rulesState as Partial<KasinoRulesState>) ?? {};
    const rulesState: KasinoRulesState = {
      hasDealt: rawRulesState.hasDealt ?? false,
      dealNumber: rawRulesState.dealNumber ?? 0,
      phase: rawRulesState.phase ?? "dealing",
      roundNumber: rawRulesState.roundNumber ?? 1,
      players: [...(rawRulesState.players ?? ["P1", "P2"])],
      lastCapturer: rawRulesState.lastCapturer ?? null,
      sweeps: { ...(rawRulesState.sweeps ?? {}) },
      scores: { ...(rawRulesState.scores ?? {}) },
      handPoints: { ...(rawRulesState.handPoints ?? {}) },
      isLastDeal: rawRulesState.isLastDeal ?? false,
      result: rawRulesState.result ?? null,
      ...(rawRulesState.ready ? { ready: { ...rawRulesState.ready } } : {}),
      ...(rawRulesState.pending
        ? { pending: structuredClone(rawRulesState.pending) }
        : {}),
    };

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

    if (rulesState.phase === "ended") return intents;

    if (rulesState.phase === "review") {
      if (state.currentPlayer === playerId) {
        intents.push({
          type: "action",
          gameId,
          playerId,
          action: READY_ACTION,
        });
      }
      return intents;
    }

    const playerHandPileId = `${playerId}-hand`;
    const playerHand = state.piles[playerHandPileId];

    if (
      !playerHand ||
      !state.currentPlayer ||
      state.currentPlayer !== playerId
    ) {
      return intents;
    }

    const candidates: ClientIntent[] = [];
    if (rulesState.pending) {
      for (const card of state.piles["table"]?.cards ?? []) {
        candidates.push({
          type: "move",
          gameId,
          playerId,
          fromPileId: "table",
          toPileId: CAPTURE_PILE,
          cardId: card.id,
        });
      }
      candidates.push({
        type: "action",
        gameId,
        playerId,
        action: TAKE_ACTION,
      });
    }
    for (const card of rulesState.pending ? [] : (playerHand.cards ?? [])) {
      candidates.push({
        type: "move",
        gameId,
        playerId,
        fromPileId: playerHandPileId,
        toPileId: CAPTURE_PILE,
        cardId: card.id,
      });
      candidates.push({
        type: "move",
        gameId,
        playerId,
        fromPileId: playerHandPileId,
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
    const rulesState = state.rulesState as KasinoRulesState;
    const { pending } = rulesState;
    const canTake =
      pending !== undefined &&
      pending.pickedCardIds.length > 0 &&
      coveredByGroups(
        pending.pickedCardIds,
        pendingGroups(
          state.allCards,
          state.piles["table"]?.cards?.map((c) => c.id) ?? [],
          pending
        ),
        true
      );
    return {
      actions:
        rulesState.phase === "review"
          ? readyGrid()
          : canTake
            ? {
                rows: 1,
                cols: 1,
                cells: [
                  {
                    id: TAKE_ACTION,
                    label: phrase("Take"),
                    row: 0,
                    col: 0,
                    enabled: true,
                  },
                ],
              }
            : { rows: 0, cols: 0, cells: [] },
      scoreboards: [
        buildScoreboard(projectPilesAfterEvents(state, []), rulesState),
      ],
    };
  },

  validate(state: ValidationState, intent: ClientIntent): ValidationResult {
    const engineEvents: EngineEvent[] = [];
    const rawRulesState = (state.rulesState as Partial<KasinoRulesState>) ?? {};

    const rulesState: KasinoRulesState = {
      hasDealt: rawRulesState.hasDealt ?? false,
      dealNumber: rawRulesState.dealNumber ?? 0,
      phase: rawRulesState.phase ?? "dealing",
      roundNumber: rawRulesState.roundNumber ?? 1,
      players: [...(rawRulesState.players ?? ["P1", "P2"])],
      lastCapturer: rawRulesState.lastCapturer ?? null,
      sweeps: { ...(rawRulesState.sweeps ?? {}) },
      scores: { ...(rawRulesState.scores ?? {}) },
      handPoints: { ...(rawRulesState.handPoints ?? {}) },
      isLastDeal: rawRulesState.isLastDeal ?? false,
      result: rawRulesState.result ?? null,
      ...(rawRulesState.ready ? { ready: { ...rawRulesState.ready } } : {}),
      ...(rawRulesState.pending
        ? { pending: structuredClone(rawRulesState.pending) }
        : {}),
    };

    if (rulesState.phase === "review") {
      if (intent.type !== "action" || intent.action !== READY_ACTION) {
        return {
          valid: false,
          reason: phrase("The hand is over. Press Ready to go on."),
          engineEvents: [],
        };
      }
      const seats = rulesState.players;
      const refused = phrase("It's not your turn to press Ready.");
      const press = pressReady({
        order: seats,
        ready: rulesState.ready,
        seat: intent.playerId,
        turn: state.currentPlayer,
        strictTurn: true,
        notYourTurn: refused,
        alreadyReady: refused,
      });
      if (!press.ok) {
        return { valid: false, reason: press.reason, engineEvents: [] };
      }
      rulesState.ready = press.ready;
      const waiting = press.waitingFor;
      if (waiting) {
        engineEvents.push({ type: "set-rules-state", rulesState });
        engineEvents.push({ type: "set-current-player", player: waiting });
        return { valid: true, engineEvents };
      }

      const projected = projectPilesAfterEvents(state, []);
      finishHand(rulesState, projected, engineEvents);
      rulesState.ready = emptyReady(seats);
      engineEvents.push({ type: "set-rules-state", rulesState });
      engineEvents.push({ type: "set-current-player", player: null });
      return { valid: true, engineEvents };
    }

    if (intent.type === "action" && intent.action === "start-game") {
      if (rulesState.phase !== "dealing" && rulesState.phase !== "ended") {
        return {
          valid: false,
          reason: phrase("The game has already started."),
          engineEvents: [],
        };
      }

      const previousPhase = rulesState.phase;
      rulesState.phase = "playing";
      rulesState.hasDealt = true;

      const isContinuation =
        previousPhase === "dealing" && rulesState.dealNumber > 0;

      if (isContinuation) {
        rulesState.roundNumber = 1;
        rulesState.isLastDeal = false;
        rulesState.lastCapturer = null;
        rulesState.sweeps = {};
        rulesState.handPoints = {};
      } else {
        // Fresh game
        rulesState.dealNumber = 1;
        rulesState.roundNumber = 1;
        rulesState.isLastDeal = false;
        rulesState.players.forEach((p) => {
          rulesState.scores[p] = 0;
          rulesState.sweeps[p] = 0;
          rulesState.handPoints[p] = 0;
        });
      }

      // Gather all cards back to deck explicitly (avoid using 'any')
      engineEvents.push(...gatherAllCards(state));

      // SHUFFLE the deck cards deterministically before starting
      const shuffledCardIds = shuffleAllCards(
        state,
        rulesState.dealNumber,
        "KASINO"
      );

      engineEvents.push({ type: "set-rules-state", rulesState });

      // Now deal from the shuffled deck directly
      const players = rulesState.players;
      const { events: dealEvents, nextIndex } = distributeRoundRobin(
        shuffledCardIds,
        players.map((p) => `${p}-hand`),
        4
      );
      engineEvents.push(...dealEvents);

      const tableCards = shuffledCardIds.slice(nextIndex, nextIndex + 4);
      engineEvents.push({
        type: "move-cards",
        fromPileId: "deck",
        toPileId: "table",
        cardIds: tableCards as [number, ...number[]],
      });

      engineEvents.push({
        type: "set-current-player",
        player: rulesState.players[0],
      });

      return { valid: true, engineEvents };
    }

    const pending = rulesState.pending;
    if (pending) {
      const tableIds = state.piles["table"]?.cards?.map((c) => c.id) ?? [];
      const groups = pendingGroups(state.allCards, tableIds, pending);
      if (intent.type === "action" && intent.action === TAKE_ACTION) {
        if (
          pending.pickedCardIds.length === 0 ||
          !coveredByGroups(pending.pickedCardIds, groups, true)
        ) {
          return {
            valid: false,
            reason: phrase(
              "Pick table cards that add up to your card's value, then press Take."
            ),
            engineEvents: [],
          };
        }
        return takeCards(
          state,
          intent.playerId,
          pending.cardId,
          pending.pickedCardIds,
          engineEvents,
          rulesState
        );
      }
      if (
        intent.type !== "move" ||
        intent.fromPileId !== "table" ||
        intent.toPileId !== CAPTURE_PILE ||
        intent.cardId === undefined
      ) {
        return {
          valid: false,
          reason: phrase(
            "Pick the table cards your card takes, moving them to Capture."
          ),
          engineEvents: [],
        };
      }
      const picked = [...pending.pickedCardIds, intent.cardId];
      if (!coveredByGroups(picked, groups, false)) {
        return {
          valid: false,
          reason: phrase(
            "That card doesn't add up to your card's value with the cards you've picked."
          ),
          engineEvents: [],
        };
      }
      engineEvents.push({
        type: "move-cards",
        fromPileId: "table",
        toPileId: CAPTURE_PILE,
        cardIds: [intent.cardId],
      });
      // Once no other table card can join, the capture is complete.
      const complete =
        coveredByGroups(picked, groups, true) &&
        tableIds
          .filter((id) => !picked.includes(id))
          .every((id) => !coveredByGroups([...picked, id], groups, false));
      if (complete) {
        return takeCards(
          state,
          intent.playerId,
          pending.cardId,
          picked,
          engineEvents,
          rulesState
        );
      }
      rulesState.pending = { cardId: pending.cardId, pickedCardIds: picked };
      engineEvents.push({ type: "set-rules-state", rulesState });
      return { valid: true, engineEvents };
    }

    if (intent.type === "move") {
      const { playerId, fromPileId, toPileId, cardId } = intent;

      if (state.currentPlayer !== playerId)
        return {
          valid: false,
          reason: phrase("It's not your turn yet."),
          engineEvents: [],
        };
      if (cardId === undefined)
        return {
          valid: false,
          reason: phrase("Choose a card from your hand."),
          engineEvents: [],
        };
      if (fromPileId !== `${playerId}-hand`)
        return {
          valid: false,
          reason: phrase("Play a card from your own hand."),
          engineEvents: [],
        };

      const isTrail = toPileId === "table";
      // A card played to the capture place captures. Games saved before it
      // existed captured by playing to the player's own won pile.
      const isCaptureAttempt =
        toPileId === CAPTURE_PILE || toPileId === `${playerId}-won`;
      if (!isTrail && !isCaptureAttempt) {
        return {
          valid: false,
          reason: phrase(
            "Play your card to the table, or to Capture to take cards with it."
          ),
          engineEvents: [],
        };
      }

      if (isTrail) {
        engineEvents.push({
          type: "move-cards",
          fromPileId,
          toPileId: "table",
          cardIds: [cardId],
        });
        return finishTurn(state, playerId, engineEvents, rulesState);
      }

      // Engine guarantees card exists in source pile
      const playedCard = state.piles[fromPileId].cards!.find(
        (c) => c.id === cardId
      )!;
      const groups = captureGroups(
        playedCard,
        state.piles["table"]?.cards ?? []
      );
      if (groups.length === 0) {
        return {
          valid: false,
          reason: phrase(
            "This card takes nothing on the table. Play it to the table."
          ),
          engineEvents: [],
        };
      }
      // Laid face up on the capture place, so everyone sees the card that
      // captures, and the cards it takes join it there before all go to
      // the player's won pile.
      engineEvents.push({
        type: "move-cards",
        fromPileId,
        toPileId: CAPTURE_PILE,
        cardIds: [cardId],
      });
      if (groups.length === 1) {
        return takeCards(
          state,
          playerId,
          cardId,
          groups[0],
          engineEvents,
          rulesState
        );
      }
      rulesState.pending = { cardId, pickedCardIds: [] };
      engineEvents.push({ type: "set-rules-state", rulesState });
      return { valid: true, engineEvents };
    }

    return {
      valid: false,
      reason: phrase("That isn't possible right now."),
      engineEvents: [],
    };
  },
};

export const kasinoPlugin: GamePlugin = {
  id: "kasino",
  ruleModule: kasinoRules,
  validationHints: {
    sharedPileIds: ["table", "deck", CAPTURE_PILE],
  },
};

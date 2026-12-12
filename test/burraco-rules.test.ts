import { test } from "node:test";
import assert from "node:assert/strict";
import { english } from "../shared/phrase.js";
import type { ClientIntent, GameState } from "../shared/schemas.js";
import { stringToSeed } from "../backend/src/util/random.js";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { stepIntent } = await import("./integration/runner/validate.js");

configureGameData(fsGameData);

const SEATS = ["S", "W", "N", "E"];
const teamOf = (seat: string) => (seat === "S" || seat === "N" ? "A" : "B");
const nextOf = (seat: string) => SEATS[(SEATS.indexOf(seat) + 1) % 4];
const partnerOf = (seat: string) => nextOf(nextOf(seat));

interface Position {
  /** Cards by label ("5♦", "Joker"), in pile order. */
  hand: string[];
  /** The melds of the seat's team. */
  melds?: string[][];
  partnerHand?: string[];
  /** The hands of the seat to the left and the seat to the right. */
  leftHand?: string[];
  rightHand?: string[];
  opponentMelds?: string[][];
  /** Deck cards, top last; the rest of the pack goes to the discard pile. */
  deck?: string[];
  deckSize?: number;
  /** The whole discard pile; the rest of the pack then goes to the deck. */
  discard?: string[];
  pozzettoTaken?: boolean;
  turnPhase?: "must-draw" | "meld-or-discard";
  totalScores?: Record<string, number>;
}

interface Built {
  state: GameState;
  seat: string;
  partner: string;
  left: string;
  right: string;
  team: string;
  opponents: string;
  /** Card ids per label as placed, in the order of `labels`. */
  ids: (labels: string[]) => number[];
}

interface RulesState {
  turnPhase: string;
  hasDealt: boolean;
  phase: string;
  dealNumber: number;
  dealerIndex: number;
  hasTakenPozzetto: Record<string, boolean>;
  pendingPozzettoPickup: Record<string, string | null>;
  pozzettoPileByTeam: Record<string, string | null>;
  totalScores: Record<string, number>;
  lastHandScores: Record<string, number>;
  terminalAfterDiscard: boolean;
  singleDiscardTurns: number;
}

const rules = (state: GameState) => state.rulesState as RulesState;

async function dealt(seed: string): Promise<GameState> {
  const fresh: GameState = {
    ...loadAndValidateGameConfig("burraco", seed),
    gameId: "burraco-rules",
  };
  const started = await stepIntent(fresh, [], {
    type: "action",
    gameId: fresh.gameId,
    playerId: fresh.players[0].id,
    action: "start-game",
  });
  assert.ok(started.valid, "the deal starts");
  return started.state;
}

/** The first seat to move, at a hand laid out as `position` describes. */
async function build(position: Position): Promise<Built> {
  const state = structuredClone(await dealt("BURRACO-RULES-1"));
  const seat = state.currentPlayer!;
  const partner = partnerOf(seat);
  const left = nextOf(seat);
  const right = nextOf(partner);
  const team = teamOf(seat);
  const opponents = teamOf(left);

  const free = new Map<string, number[]>();
  for (const card of Object.values(state.cards)) {
    const label = card.rank === "JOKER" ? "Joker" : card.label!;
    free.set(label, [...(free.get(label) ?? []), card.id]);
  }
  const placedByLabel = new Map<string, number[]>();
  const take = (labels: string[]) =>
    labels.map((label) => {
      const id = free.get(label)?.shift();
      assert.ok(id !== undefined, `a free ${label}`);
      placedByLabel.set(label, [...(placedByLabel.get(label) ?? []), id]);
      return id;
    });

  for (const pile of Object.values(state.piles)) pile.cardIds = [];
  state.piles[`${seat}-hand`].cardIds = take(position.hand);
  state.piles[`${partner}-hand`].cardIds = take(
    position.partnerHand ?? ["3♣", "4♣", "9♥"]
  );
  state.piles[`${left}-hand`].cardIds = take(
    position.leftHand ?? ["3♦", "4♦", "9♣"]
  );
  state.piles[`${right}-hand`].cardIds = take(
    position.rightHand ?? ["3♥", "4♥", "9♦"]
  );
  (position.melds ?? []).forEach((meld, i) => {
    state.piles[`${team}-meld-${i + 1}`].cardIds = take(meld);
  });
  (position.opponentMelds ?? []).forEach((meld, i) => {
    state.piles[`${opponents}-meld-${i + 1}`].cardIds = take(meld);
  });
  const deckTop = take(position.deck ?? []);
  const discard = position.discard ? take(position.discard) : null;
  const rest = [...free.values()].flat();
  state.piles["pozzetto-1"].cardIds = rest.splice(0, 11);
  if (!position.pozzettoTaken) {
    state.piles["pozzetto-2"].cardIds = rest.splice(0, 11);
  }
  if (discard) {
    state.piles.deck.cardIds = [...rest, ...deckTop];
    state.piles.discard.cardIds = discard;
  } else {
    const deckSize = position.deckSize ?? 20;
    state.piles.deck.cardIds = [
      ...rest.splice(0, Math.max(0, deckSize - deckTop.length)),
      ...deckTop,
    ];
    state.piles.discard.cardIds = rest;
  }

  const rulesState = rules(state);
  rulesState.turnPhase = position.turnPhase ?? "meld-or-discard";
  rulesState.hasTakenPozzetto = {
    ...rulesState.hasTakenPozzetto,
    [team]: position.pozzettoTaken ?? false,
  };
  if (position.pozzettoTaken) {
    rulesState.pozzettoPileByTeam = {
      ...rulesState.pozzettoPileByTeam,
      [team]: "pozzetto-2",
    };
  }
  if (position.totalScores) rulesState.totalScores = position.totalScores;

  const placed = (labels: string[]) => {
    const seen = new Map<string, number>();
    return labels.map((label) => {
      const n = seen.get(label) ?? 0;
      seen.set(label, n + 1);
      return placedByLabel.get(label)![n];
    });
  };
  return {
    state,
    seat,
    partner,
    left,
    right,
    team,
    opponents,
    ids: placed,
  };
}

function move(
  state: GameState,
  playerId: string,
  fromPileId: string,
  toPileId: string,
  cardIds: number[]
) {
  const intent: ClientIntent = {
    type: "move",
    gameId: state.gameId,
    playerId,
    fromPileId,
    toPileId,
    ...(cardIds.length === 1 ? { cardId: cardIds[0] } : { cardIds }),
  } as ClientIntent;
  return stepIntent(state, [], intent);
}

async function ok(step: ReturnType<typeof move>): Promise<GameState> {
  const result = await step;
  assert.ok(result.valid, JSON.stringify(result));
  return result.state;
}

/** `seat` draws the top card of the deck and discards its first card. */
async function drawAndDiscard(state: GameState, seat: string) {
  const top = state.piles.deck.cardIds.at(-1)!;
  const drawn = await ok(move(state, seat, "deck", `${seat}-hand`, [top]));
  const first = drawn.piles[`${seat}-hand`].cardIds[0];
  return ok(move(drawn, seat, `${seat}-hand`, "discard", [first]));
}

/** `seat` takes the one-card discard pile and discards its first card. */
async function takeSingleAndDiscard(state: GameState, seat: string) {
  const [top] = state.piles.discard.cardIds;
  const taken = await ok(move(state, seat, "discard", `${seat}-hand`, [top]));
  const first = taken.piles[`${seat}-hand`].cardIds[0];
  return ok(move(taken, seat, `${seat}-hand`, "discard", [first]));
}

const labelsOf = (state: GameState, pileId: string) =>
  state.piles[pileId].cardIds.map((id) =>
    state.cards[id].rank === "JOKER" ? "Joker" : state.cards[id].label
  );

test("Burraco is four players, partners sitting opposite, with a row of melds for each team", async () => {
  const state = await dealt("BURRACO-RULES-1");
  assert.deepEqual(
    state.players.map((p) => p.id),
    SEATS
  );
  for (const seat of SEATS) {
    assert.equal(state.piles[`${seat}-hand`].cardIds.length, 11);
  }
  assert.equal(state.piles["pozzetto-1"].cardIds.length, 11);
  assert.equal(state.piles["pozzetto-2"].cardIds.length, 11);
  assert.equal(state.piles.discard.cardIds.length, 1);
  assert.equal(state.piles.deck.cardIds.length, 41);
  assert.deepEqual(state.piles["A-meld-1"].team, ["S", "N"]);
  assert.deepEqual(state.piles["B-meld-1"].team, ["W", "E"]);
});

test("the first Burraco dealer comes from the seed, the player on the dealer's left begins, and the deal passes left", async () => {
  for (const seed of ["BURRACO-DEALER-1", "BURRACO-DEALER-2"]) {
    const state = await dealt(seed);
    const dealer = SEATS[stringToSeed(seed) % 4];
    assert.equal(rules(state).dealerIndex, SEATS.indexOf(dealer));
    assert.equal(state.currentPlayer, nextOf(dealer), seed);
  }
  const firstDealers = new Set(
    ["D1", "D2", "D3", "D4", "D5", "D6"].map(
      (seed) => SEATS[stringToSeed(seed) % 4]
    )
  );
  assert.ok(firstDealers.size > 1, "the seed varies the first dealer");

  const { state, seat } = await build({
    hand: ["K♣"],
    melds: [["3♠", "4♠", "5♠", "6♠", "7♠", "8♠", "9♠"]],
    pozzettoTaken: true,
  });
  const dealerBefore = rules(state).dealerIndex;
  const ended = await ok(
    move(
      state,
      seat,
      `${seat}-hand`,
      "discard",
      state.piles[`${seat}-hand`].cardIds
    )
  );
  const next = await stepIntent(ended, [], {
    type: "action",
    gameId: ended.gameId,
    playerId: "S",
    action: "start-game",
  });
  assert.ok(next.valid, JSON.stringify(next));
  assert.equal(rules(next.state).dealerIndex, (dealerBefore + 1) % 4);
  assert.equal(next.state.currentPlayer, nextOf(SEATS[(dealerBefore + 1) % 4]));
});

async function addToMeld(meld: string[], card: string) {
  const { state, seat, team } = await build({
    hand: [card, "9♥", "10♥"],
    melds: [meld],
  });
  const [cardId] = state.piles[`${seat}-hand`].cardIds;
  const result = await move(state, seat, `${seat}-hand`, `${team}-meld-1`, [
    cardId,
  ]);
  return { result, team };
}

test("a Burraco seat adds to a meld its partner began", async () => {
  const { state, partner, team } = await build({
    hand: ["9♥"],
    partnerHand: ["8♦", "K♠", "K♥"],
    melds: [["5♦", "6♦", "7♦"]],
  });
  state.currentPlayer = partner;
  const [eight] = state.piles[`${partner}-hand`].cardIds;
  const after = await ok(
    move(state, partner, `${partner}-hand`, `${team}-meld-1`, [eight])
  );
  assert.deepEqual(labelsOf(after, `${team}-meld-1`), ["5♦", "6♦", "7♦", "8♦"]);
});

test("a Burraco seat can't add to the other team's melds", async () => {
  const { state, seat, opponents } = await build({
    hand: ["8♦", "9♥", "10♥"],
    opponentMelds: [["5♦", "6♦", "7♦"]],
  });
  const [eight] = state.piles[`${seat}-hand`].cardIds;
  const result = await move(
    state,
    seat,
    `${seat}-hand`,
    `${opponents}-meld-1`,
    [eight]
  );
  assert.equal(result.valid, false);
});

test("a Burraco wild at the top of a run keeps its card when the run grows past it", async () => {
  const { result, team } = await addToMeld(["5♦", "6♦", "2♣"], "8♦");
  assert.ok(result.valid, JSON.stringify(result));
  assert.deepEqual(labelsOf(result.state, `${team}-meld-1`), [
    "5♦",
    "6♦",
    "2♣",
    "8♦",
  ]);
});

test("a Burraco joker at the top of a run keeps its card when the run grows past it", async () => {
  const { result, team } = await addToMeld(["5♦", "6♦", "Joker"], "8♦");
  assert.ok(result.valid, JSON.stringify(result));
  assert.deepEqual(labelsOf(result.state, `${team}-meld-1`), [
    "5♦",
    "6♦",
    "Joker",
    "8♦",
  ]);
});

test("a Burraco wild standing for a 7 can't be moved to stand for a 4", async () => {
  const { result } = await addToMeld(["5♦", "6♦", "2♣"], "3♦");
  assert.equal(result.valid, false);
  assert.match(
    english(result.reason),
    /can only be replaced by the card it stands for/
  );
});

test("a Burraco joker in the middle of a run is replaced by the card it stands for", async () => {
  const { result, team } = await addToMeld(["3♦", "Joker", "5♦"], "4♦");
  assert.ok(result.valid, JSON.stringify(result));
  assert.deepEqual(labelsOf(result.state, `${team}-meld-1`), [
    "3♦",
    "4♦",
    "5♦",
    "Joker",
  ]);
});

test("a Burraco 2 in the middle of a run is replaced by the card it stands for", async () => {
  const { result, team } = await addToMeld(["3♦", "2♣", "5♦"], "4♦");
  assert.ok(result.valid, JSON.stringify(result));
  assert.deepEqual(labelsOf(result.state, `${team}-meld-1`), [
    "3♦",
    "4♦",
    "5♦",
    "2♣",
  ]);
});

test("a Burraco wild in the middle of a run can't be replaced by another card", async () => {
  const { result } = await addToMeld(["3♦", "Joker", "6♦"], "4♦");
  assert.equal(result.valid, false);
});

const fullRun = [
  "A♥",
  "2♥",
  "3♥",
  "4♥",
  "5♥",
  "6♥",
  "7♥",
  "8♥",
  "9♥",
  "10♥",
  "J♥",
  "Q♥",
  "K♥",
];

test("a Burraco 13-card natural run takes one wild as a 14th card, and no more", async () => {
  const first = await build({
    hand: ["2♣", "Joker", "9♠"],
    melds: [fullRun],
    rightHand: ["3♦", "4♦", "9♦"],
  });
  const [two, joker] = first.state.piles[`${first.seat}-hand`].cardIds;
  const pile = `${first.team}-meld-1`;
  const added = await ok(
    move(first.state, first.seat, `${first.seat}-hand`, pile, [two])
  );
  assert.equal(added.piles[pile].cardIds.length, 14);

  const second = await move(added, first.seat, `${first.seat}-hand`, pile, [
    joker,
  ]);
  assert.equal(second.valid, false);
});

test("a Burraco team may not start a second set of a rank it already has on the table", async () => {
  const { state, seat, team, ids } = await build({
    hand: ["9♣", "9♦", "9♥", "4♠", "5♠"],
    melds: [["9♠", "9♣", "9♦"]],
    leftHand: ["3♦", "4♦", "8♣"],
    partnerHand: ["3♣", "4♣", "8♥"],
    rightHand: ["3♥", "4♥", "8♦"],
  });
  const result = await move(
    state,
    seat,
    `${seat}-hand`,
    `${team}-meld-2`,
    ids(["9♣", "9♦", "9♥"]).slice(0, 3)
  );
  assert.equal(result.valid, false);
  assert.match(english(result.reason), /team already has a set of 9s/);
});

/** The ids of the cards a meld pile's burraco marker turns sideways. */
function sideways(state: GameState, pileId: string): number[] {
  return state.piles[pileId].cardIds.filter(
    (id) => state.cardVisuals?.[id]?.rotationDeg === 90
  );
}

test("a Burraco clean burraco shows two sideways cards and a dirty one shows one", async () => {
  const { state, seat, team } = await build({
    hand: ["8♠", "10♦", "4♠", "5♠"],
    melds: [
      ["2♠", "3♠", "4♠", "5♠", "6♠", "7♠"],
      ["4♦", "5♦", "6♦", "7♦", "Joker", "9♦"],
    ],
    leftHand: ["3♦", "8♣", "9♣"],
    rightHand: ["3♥", "4♥", "8♥"],
  });
  const [eight, ten] = state.piles[`${seat}-hand`].cardIds;
  const clean = await ok(
    move(state, seat, `${seat}-hand`, `${team}-meld-1`, [eight])
  );
  assert.equal(sideways(clean, `${team}-meld-1`).length, 2);
  assert.equal(sideways(clean, `${team}-meld-2`).length, 0);

  const dirty = await ok(
    move(clean, seat, `${seat}-hand`, `${team}-meld-2`, [ten])
  );
  assert.equal(sideways(dirty, `${team}-meld-2`).length, 1);
  assert.equal(sideways(dirty, `${team}-meld-1`).length, 2);
});

test("a Burraco seat that melds its whole hand takes the team's pozzetto at once and plays on", async () => {
  const { state, seat, team } = await build({ hand: ["9♣", "9♦", "9♥"] });
  const pozzetto = [...state.piles["pozzetto-1"].cardIds];
  const after = await ok(
    move(
      state,
      seat,
      `${seat}-hand`,
      `${team}-meld-1`,
      state.piles[`${seat}-hand`].cardIds
    )
  );
  assert.deepEqual(
    [...after.piles[`${seat}-hand`].cardIds].sort(),
    [...pozzetto].sort()
  );
  assert.equal(after.piles["pozzetto-1"].cardIds.length, 0);
  assert.equal(after.currentPlayer, seat);
  assert.equal(rules(after).turnPhase, "meld-or-discard");
  assert.equal(rules(after).hasTakenPozzetto[team], true);
});

test("a Burraco seat that discards its last card picks up the pozzetto after its partner has discarded", async () => {
  const { state, seat, left, partner, right, team } = await build({
    hand: ["9♣"],
  });
  const pozzetto = [...state.piles["pozzetto-1"].cardIds];
  const discarded = await ok(
    move(
      state,
      seat,
      `${seat}-hand`,
      "discard",
      state.piles[`${seat}-hand`].cardIds
    )
  );
  assert.equal(discarded.currentPlayer, left);
  assert.equal(discarded.piles[`${seat}-hand`].cardIds.length, 0);
  assert.equal(discarded.piles["pozzetto-1"].cardIds.length, 11);
  assert.equal(rules(discarded).pendingPozzettoPickup[team], seat);
  assert.equal(rules(discarded).hasTakenPozzetto[team], true);

  const afterLeft = await drawAndDiscard(discarded, left);
  assert.equal(afterLeft.currentPlayer, partner);
  assert.equal(afterLeft.piles[`${seat}-hand`].cardIds.length, 0);
  assert.equal(afterLeft.piles["pozzetto-1"].cardIds.length, 11);

  const afterPartner = await drawAndDiscard(afterLeft, partner);
  assert.equal(afterPartner.currentPlayer, right);
  assert.deepEqual(
    [...afterPartner.piles[`${seat}-hand`].cardIds].sort(),
    [...pozzetto].sort()
  );
  assert.equal(rules(afterPartner).pendingPozzettoPickup[team], null);
});

test("the other Burraco pozzetto goes to the first player of the other team to run out", async () => {
  const { state, seat, left, team, opponents } = await build({
    hand: ["9♣", "9♦", "9♥"],
    leftHand: ["8♣", "8♦"],
    deck: ["8♥"],
  });
  const afterSeat = await ok(
    move(
      state,
      seat,
      `${seat}-hand`,
      `${team}-meld-1`,
      state.piles[`${seat}-hand`].cardIds
    )
  );
  const first = afterSeat.piles[`${seat}-hand`].cardIds[0];
  const passed = await ok(
    move(afterSeat, seat, `${seat}-hand`, "discard", [first])
  );
  const top = passed.piles.deck.cardIds.at(-1)!;
  const drawn = await ok(move(passed, left, "deck", `${left}-hand`, [top]));
  const melded = await ok(
    move(
      drawn,
      left,
      `${left}-hand`,
      `${opponents}-meld-1`,
      drawn.piles[`${left}-hand`].cardIds
    )
  );
  assert.equal(rules(melded).pozzettoPileByTeam[team], "pozzetto-1");
  assert.equal(rules(melded).pozzettoPileByTeam[opponents], "pozzetto-2");
  assert.equal(melded.piles[`${left}-hand`].cardIds.length, 11);
});

test("a Burraco seat whose partner already took the pozzetto can't run out by discarding without a burraco", async () => {
  const { state, seat } = await build({
    hand: ["K♣"],
    melds: [["3♠", "4♠", "5♠"]],
    pozzettoTaken: true,
  });
  const result = await move(
    state,
    seat,
    `${seat}-hand`,
    "discard",
    state.piles[`${seat}-hand`].cardIds
  );
  assert.equal(result.valid, false);
  assert.match(english(result.reason), /at least one burraco/);
});

const burraco = ["3♠", "4♠", "5♠", "6♠", "7♠", "8♠", "9♠"];

test("a Burraco seat closes on its partner's burraco, and each team scores its melds less both partners' hands", async () => {
  const { state, seat, team, opponents } = await build({
    hand: ["K♣"],
    melds: [burraco, ["Q♦", "Q♣", "2♥"]],
    pozzettoTaken: true,
    partnerHand: ["4♣"],
    leftHand: ["A♥", "Joker"],
    rightHand: ["5♣"],
    opponentMelds: [["5♥", "5♣", "5♦"]],
  });
  const after = await ok(
    move(
      state,
      seat,
      `${seat}-hand`,
      "discard",
      state.piles[`${seat}-hand`].cardIds
    )
  );
  const rs = rules(after);
  // melds 7x5 + 10 + 10 + 10 + 20 = 85, clean burraco 200, closing 100,
  // less the partner's 4 (5)
  // the others: melds 15, less A 15, Joker 30 and 5 (5), less 100 for no pozzetto
  assert.deepEqual(rs.lastHandScores, { [team]: 380, [opponents]: -135 });
  assert.deepEqual(rs.totalScores, { [team]: 380, [opponents]: -135 });
  assert.equal(rs.hasDealt, false);
  assert.equal(rs.dealNumber, 1);
  assert.equal(after.currentPlayer, null);
  assert.equal(after.winner, null);
});

test("a dirty Burraco burraco scores 100", async () => {
  const { state, seat, team, opponents } = await build({
    hand: ["K♣"],
    melds: [["3♠", "4♠", "Joker", "6♠", "7♠", "8♠", "9♠"]],
    pozzettoTaken: true,
    partnerHand: ["K♦"],
    leftHand: ["4♣"],
    rightHand: ["3♣"],
  });
  const after = await ok(
    move(
      state,
      seat,
      `${seat}-hand`,
      "discard",
      state.piles[`${seat}-hand`].cardIds
    )
  );
  // melds 5+5+30+5+5+10+10 = 70, dirty burraco 100, closing 100, less K 10
  assert.deepEqual(rules(after).lastHandScores, {
    [team]: 260,
    [opponents]: -110,
  });
});

test("a Burraco seat can't close without a burraco", async () => {
  const { state, seat } = await build({
    hand: ["K♣"],
    melds: [["3♠", "4♠", "5♠"]],
    pozzettoTaken: true,
  });
  const result = await move(
    state,
    seat,
    `${seat}-hand`,
    "discard",
    state.piles[`${seat}-hand`].cardIds
  );
  assert.equal(result.valid, false);
  assert.match(english(result.reason), /at least one burraco/);
});

test("a Burraco seat can't close by discarding a wild card", async () => {
  const { state, seat } = await build({
    hand: ["2♣"],
    melds: [burraco],
    pozzettoTaken: true,
  });
  const result = await move(
    state,
    seat,
    `${seat}-hand`,
    "discard",
    state.piles[`${seat}-hand`].cardIds
  );
  assert.equal(result.valid, false);
  assert.match(english(result.reason), /discarding a wild card/);
});

test("a Burraco seat whose team has not taken its pozzetto takes it instead of closing", async () => {
  const { state, seat, left } = await build({
    hand: ["K♣"],
    melds: [burraco],
  });
  const after = await ok(
    move(
      state,
      seat,
      `${seat}-hand`,
      "discard",
      state.piles[`${seat}-hand`].cardIds
    )
  );
  assert.equal(rules(after).hasDealt, true, "the hand goes on");
  assert.equal(after.currentPlayer, left);
});

test("a Burraco match ends when a team passes 2000, and the higher total wins for both partners", async () => {
  const { state, seat, partner, team, opponents } = await build({
    hand: ["K♣"],
    melds: [burraco],
    pozzettoTaken: true,
    partnerHand: ["4♦"],
    leftHand: ["4♣"],
    rightHand: ["3♣"],
    totalScores: { A: 1800, B: 1800 },
  });
  const after = await ok(
    move(
      state,
      seat,
      `${seat}-hand`,
      "discard",
      state.piles[`${seat}-hand`].cardIds
    )
  );
  // 7 spades 45 + clean 200 + closing 100 - 5 = 340; the others -110
  assert.deepEqual(rules(after).totalScores, {
    [team]: 2140,
    [opponents]: 1690,
  });
  assert.deepEqual(after.outcome, {
    kind: "won",
    winners: [seat, partner].sort((a, b) =>
      SEATS.indexOf(a) < SEATS.indexOf(b) ? -1 : 1
    ),
  });
  assert.equal(rules(after).phase, "ended");
  assert.equal(after.currentPlayer, null);
});

test("a Burraco match whose totals are level past 2000 is a tie", async () => {
  const { state, seat, team, opponents } = await build({
    hand: ["K♣"],
    melds: [burraco],
    pozzettoTaken: true,
    partnerHand: ["4♦"],
    leftHand: ["4♣"],
    rightHand: ["3♣"],
  });
  rules(state).totalScores = { [team]: 1800, [opponents]: 2250 };
  const after = await ok(
    move(
      state,
      seat,
      `${seat}-hand`,
      "discard",
      state.piles[`${seat}-hand`].cardIds
    )
  );
  assert.deepEqual(rules(after).totalScores, {
    [team]: 2140,
    [opponents]: 2140,
  });
  assert.equal(after.winner, null);
  assert.deepEqual(after.outcome, { kind: "tie" });
  assert.equal(rules(after).phase, "ended");
});

test("a Burraco hand ends at the discard after the third-last card is drawn", async () => {
  const { state, seat, opponents } = await build({
    hand: ["K♣", "4♦"],
    melds: [["3♠", "4♠", "5♠"]],
    leftHand: ["4♣"],
    rightHand: ["3♣"],
    deckSize: 3,
    turnPhase: "must-draw",
  });
  const top = state.piles.deck.cardIds.at(-1)!;
  const drawn = await ok(move(state, seat, "deck", `${seat}-hand`, [top]));
  assert.equal(rules(drawn).terminalAfterDiscard, true);
  const discard = drawn.piles[`${seat}-hand`].cardIds.find((id) => id !== top)!;
  const ended = await ok(
    move(drawn, seat, `${seat}-hand`, "discard", [discard])
  );
  assert.equal(ended.piles.deck.cardIds.length, 2);
  assert.equal(rules(ended).hasDealt, false);
  assert.equal(ended.currentPlayer, null);
  // nobody closed: the others hold 4 and 3 (10) and have no pozzetto
  assert.equal(rules(ended).lastHandScores[opponents], -110);
});

test("a Burraco seat can't draw from an empty deck", async () => {
  const { state, seat } = await build({
    hand: ["K♣"],
    deckSize: 0,
    turnPhase: "must-draw",
  });
  const intent = {
    type: "move",
    gameId: state.gameId,
    playerId: seat,
    fromPileId: "deck",
    toPileId: `${seat}-hand`,
    cardId: 1,
  } as ClientIntent;
  const result = await stepIntent(state, [], intent);
  assert.equal(result.valid, false);
});

const stalemate: Position = {
  hand: ["K♣", "4♠"],
  partnerHand: ["K♦", "4♥"],
  leftHand: ["Q♣", "5♠"],
  rightHand: ["Q♦", "5♥"],
  discard: ["7♣"],
  turnPhase: "must-draw",
};

test("a Burraco hand ends when all four players in turn take the one-card discard pile and discard another", async () => {
  const { state, seat, left, partner, right, team, opponents } =
    await build(stalemate);
  let current = state;
  for (const player of [seat, left, partner]) {
    current = await takeSingleAndDiscard(current, player);
    assert.equal(rules(current).hasDealt, true);
  }
  assert.equal(rules(current).singleDiscardTurns, 3);
  const ended = await takeSingleAndDiscard(current, right);
  const rs = rules(ended);
  assert.equal(rs.hasDealt, false, "the hand is over");
  assert.equal(rs.dealNumber, 1);
  assert.equal(ended.currentPlayer, null);
  // no closing bonus: hands and the missing pozzetto count against each team
  assert.ok(rs.lastHandScores[team] < 0);
  assert.ok(rs.lastHandScores[opponents] < 0);
});

test("a draw from the Burraco deck breaks a run of one-card discard takes", async () => {
  const { state, seat, left, partner } = await build(stalemate);
  let current = await takeSingleAndDiscard(state, seat);
  current = await takeSingleAndDiscard(current, left);
  assert.equal(rules(current).singleDiscardTurns, 2);
  current = await drawAndDiscard(current, partner);
  assert.equal(rules(current).singleDiscardTurns, 0);
  assert.equal(rules(current).hasDealt, true, "the hand goes on");
});

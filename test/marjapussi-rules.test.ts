import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent, GameEvent, GameState } from "../shared/schemas.js";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { stepIntent, legalIntentsForPlayer } =
  await import("./integration/runner/validate.js");
const { english } = await import("../shared/phrase.js");
const { stringToSeed } = await import("../backend/src/util/random.js");

configureGameData(fsGameData);

const SEATS = ["N", "E", "S", "W"] as const;
type Seat = (typeof SEATS)[number];

interface Rs {
  trumpSuit: string | null;
  marriages: { suit: string; team: string; points: number }[];
  canDeclare: boolean;
  broken: Record<Seat, boolean>;
  pendingAsk: { asker: string } | null;
}

async function dealt(seed = "MARJAPUSSI-RULES") {
  const state: GameState = {
    ...loadAndValidateGameConfig("marjapussi", seed),
    gameId: "marjapussi-rules",
  };
  const stepped = await stepIntent(state, [], {
    type: "action",
    gameId: state.gameId,
    playerId: "N",
    action: "start-game",
  });
  assert.ok(stepped.valid);
  return { state: stepped.state, events: stepped.engineEvents };
}

function cardId(state: GameState, code: string): number {
  const rank = code.slice(0, -1);
  const suit = { s: "spades", h: "hearts", d: "diamonds", c: "clubs" }[
    code.slice(-1)
  ];
  const entry = Object.entries(state.cards).find(
    ([, card]) => card.rank === rank && card.suit === suit
  );
  assert.ok(entry, `card ${code}`);
  return Number(entry[0]);
}

/**
 * The hands as given, the rest of the pack in the deck, `lead` to lead
 * trick 2 having just won trick 1 (so it may try one declaration).
 */
async function table(
  hands: Partial<Record<Seat, string[]>>,
  lead: Seat,
  rules: Record<string, unknown> = {}
) {
  const base = await dealt();
  const events: GameEvent[] = [...base.events];
  const piles = structuredClone(base.state.piles);
  for (const pile of Object.values(piles)) pile.cardIds = [];
  const placed = new Set<number>();
  for (const seat of SEATS) {
    for (const code of hands[seat] ?? []) {
      const id = cardId(base.state, code);
      assert.ok(!placed.has(id), `${code} placed once`);
      placed.add(id);
      piles[`${seat}-hand`].cardIds.push(id);
    }
  }
  piles.deck.cardIds = Object.keys(base.state.cards)
    .map(Number)
    .filter((id) => !placed.has(id));
  let state: GameState = {
    ...base.state,
    piles,
    currentPlayer: lead,
    rulesState: {
      ...(base.state.rulesState as Record<string, unknown>),
      trickNumber: 2,
      trickLeader: lead,
      canDeclare: true,
      ...rules,
    },
  };
  const act = async (seat: Seat, intent: Record<string, unknown>) => {
    const stepped = await stepIntent(state, events, {
      ...intent,
      playerId: seat,
      gameId: state.gameId,
    } as ClientIntent);
    if (stepped.valid) {
      events.push(...stepped.engineEvents);
      state = stepped.state;
    }
    return stepped;
  };
  return {
    get state() {
      return state;
    },
    get rs() {
      return state.rulesState as Rs;
    },
    action: (seat: Seat, action: string) =>
      act(seat, { type: "action", action }),
    play: (seat: Seat, code: string) =>
      act(seat, {
        type: "move",
        fromPileId: `${seat}-hand`,
        toPileId: "trick",
        cardId: cardId(state, code),
      }),
    actions: (seat: Seat) =>
      legalIntentsForPlayer(state, events, seat)
        .filter((i) => i.type === "action")
        .map((i) => (i as { action: string }).action)
        .sort(),
    announcements: () =>
      events
        .filter((e) => e.type === "announce")
        .map((e) =>
          english((e as { text: Parameters<typeof english>[0] }).text)
        ),
  };
}

const refusal = (result: Awaited<ReturnType<typeof stepIntent>>) => {
  assert.equal(result.valid, false);
  return english((result as { reason: Parameters<typeof english>[0] }).reason);
};

test("Marjapussi: the first dealer comes from the seed and the leader sits on the dealer's left", async () => {
  for (const seed of [
    "MP-DEALER-A",
    "MP-DEALER-B",
    "MP-DEALER-C",
    "MP-DEALER-D",
  ]) {
    const { state } = await dealt(seed);
    const dealer = stringToSeed(seed) % 4;
    assert.equal(state.currentPlayer, SEATS[(dealer + 1) % 4], seed);
  }
});

test("Marjapussi: the first leader of a deal has won no trick, so cannot declare", async () => {
  const { state, events } = await dealt();
  const leader = state.currentPlayer as string;
  const actions = legalIntentsForPlayer(state, events, leader).filter(
    (i) => i.type === "action"
  );
  assert.deepEqual(actions, []);
});

test("Marjapussi: the first marriage sets trumps for 2 game points; a later one scores 1 and keeps trumps", async () => {
  const t = await table(
    {
      N: ["Ks", "Qs", "Kh", "Qh", "6c"],
      E: ["6d", "7d", "8d", "9d", "7c"],
      S: ["10d", "Jd", "Qd", "Ad", "8c"],
      W: ["6h", "7h", "8h", "9h", "9c"],
    },
    "N"
  );
  assert.ok((await t.action("N", "declare-marriage-self-spades")).valid);
  assert.equal(t.rs.trumpSuit, "spades");
  assert.deepEqual(t.rs.marriages, [{ suit: "spades", team: "NS", points: 2 }]);
  assert.match(
    refusal(await t.action("N", "declare-marriage-self-hearts")),
    /one attempt/
  );
  // N takes trick 2 with the trump-led spade and may try again.
  assert.ok((await t.play("N", "Ks")).valid);
  assert.ok((await t.play("E", "6d")).valid);
  assert.ok((await t.play("S", "10d")).valid);
  assert.ok((await t.play("W", "6h")).valid);
  assert.equal(t.state.currentPlayer, "N");
  assert.ok((await t.action("N", "declare-marriage-self-hearts")).valid);
  assert.equal(t.rs.trumpSuit, "spades");
  assert.deepEqual(t.rs.marriages, [
    { suit: "spades", team: "NS", points: 2 },
    { suit: "hearts", team: "NS", points: 1 },
  ]);
});

test("Marjapussi: asking partner is offered whatever partner holds", async () => {
  const withMarriage = await table(
    { N: ["6c", "7c"], S: ["Kd", "Qd"], E: ["8c"], W: ["9c"] },
    "N"
  );
  const without = await table(
    { N: ["6c", "7c"], S: ["Kd", "6d"], E: ["8c"], W: ["9c"] },
    "N"
  );
  assert.deepEqual(withMarriage.actions("N"), ["ask-partner-marriage"]);
  assert.deepEqual(without.actions("N"), ["ask-partner-marriage"]);
});

test("Marjapussi: a failed ask for partner's marriage uses the attempt and sets no trumps", async () => {
  const t = await table(
    { N: ["Kh", "Qh", "6c"], S: ["Kd", "6d"], E: ["8c"], W: ["9c"] },
    "N"
  );
  assert.ok((await t.action("N", "ask-partner-marriage")).valid);
  assert.equal(t.rs.trumpSuit, null);
  assert.deepEqual(t.rs.marriages, []);
  assert.equal(t.state.currentPlayer, "N");
  assert.deepEqual(t.actions("N"), []);
  assert.match(t.announcements().at(-1) ?? "", /S has no marriage/);
  // A refused ask breaks nothing.
  assert.equal(t.rs.broken.N, false);
});

test("Marjapussi: partner names the suit when holding two marriages; the asker's own marriages break", async () => {
  const t = await table(
    {
      N: ["Kh", "Qh", "Ac", "6c"],
      S: ["Kd", "Qd", "Ks", "Qs", "7c"],
      E: ["8c", "6h", "7h", "8h"],
      W: ["9c", "9h", "10h", "Jh"],
    },
    "N"
  );
  assert.ok((await t.action("N", "ask-partner-marriage")).valid);
  assert.equal(t.state.currentPlayer, "S");
  assert.deepEqual(t.actions("S"), [
    "answer-marriage-diamonds",
    "answer-marriage-spades",
  ]);
  assert.deepEqual(t.actions("N"), []);
  assert.ok((await t.action("S", "answer-marriage-spades")).valid);
  assert.equal(t.rs.trumpSuit, "spades");
  assert.deepEqual(t.rs.marriages, [{ suit: "spades", team: "NS", points: 2 }]);
  assert.equal(t.state.currentPlayer, "N");
  assert.equal(t.rs.broken.N, true);
  assert.equal(t.rs.broken.S, false);
  // N wins trick 2 with A♣; N's hearts marriage is broken, but N may still
  // ask S, who still holds diamonds.
  assert.ok((await t.play("N", "Ac")).valid);
  assert.ok((await t.play("E", "8c")).valid);
  assert.ok((await t.play("S", "7c")).valid);
  assert.ok((await t.play("W", "9c")).valid);
  assert.deepEqual(t.actions("N"), ["ask-partner-marriage"]);
  assert.match(
    refusal(await t.action("N", "declare-marriage-self-hearts")),
    /broken/
  );
  assert.ok((await t.action("N", "ask-partner-marriage")).valid);
  assert.deepEqual(t.rs.marriages.at(-1), {
    suit: "diamonds",
    team: "NS",
    points: 1,
  });
});

test("Marjapussi: a half marriage answered yes sets trumps and breaks both hands' marriages", async () => {
  const t = await table(
    {
      N: ["Ks", "Kh", "Qh", "Ac"],
      S: ["Qs", "Kd", "Qd", "7c"],
      E: ["8c", "6h", "7h", "8h"],
      W: ["9c", "9h", "10h", "Jh"],
    },
    "N"
  );
  assert.deepEqual(t.actions("N"), [
    "ask-half-spades",
    "ask-partner-marriage",
    "declare-marriage-self-hearts",
  ]);
  assert.ok((await t.action("N", "ask-half-spades")).valid);
  assert.equal(t.rs.trumpSuit, "spades");
  assert.deepEqual(t.rs.marriages, [{ suit: "spades", team: "NS", points: 2 }]);
  assert.deepEqual(
    { N: t.rs.broken.N, S: t.rs.broken.S },
    { N: true, S: true }
  );
  assert.ok((await t.play("N", "Ac")).valid);
  assert.ok((await t.play("E", "8c")).valid);
  assert.ok((await t.play("S", "7c")).valid);
  assert.ok((await t.play("W", "9c")).valid);
  // Both hands are broken, and N's only lone King is in a declared suit.
  assert.deepEqual(t.actions("N"), []);
  assert.match(refusal(await t.action("N", "ask-partner-marriage")), /broken/);
});

test("Marjapussi: a half marriage answered no uses the attempt", async () => {
  const t = await table(
    { N: ["Ks", "6c"], S: ["7s", "7c"], E: ["8c"], W: ["9c"] },
    "N"
  );
  assert.ok((await t.action("N", "ask-half-spades")).valid);
  assert.equal(t.rs.trumpSuit, null);
  assert.deepEqual(t.actions("N"), []);
  assert.match(t.announcements().at(-1) ?? "", /S doesn't have the other half/);
});

test("Marjapussi: a player who can beat the highest card must, even over partner", async () => {
  const t = await table(
    {
      N: ["10s", "6c"],
      E: ["6s", "7c"],
      S: ["Js", "As"],
      W: ["8c", "9c"],
    },
    "N",
    { canDeclare: false }
  );
  assert.ok((await t.play("N", "10s")).valid);
  assert.ok((await t.play("E", "6s")).valid);
  assert.match(refusal(await t.play("S", "Js")), /beat/);
  assert.ok((await t.play("S", "As")).valid);
});

test("Marjapussi: following a trumped trick needs no beating; a void player must overtrump if able", async () => {
  const t = await table(
    {
      N: ["10d", "6c"],
      E: ["9h", "7c"],
      S: ["6d", "Jd"],
      W: ["7h", "Ah"],
    },
    "N",
    { canDeclare: false, trumpSuit: "hearts" }
  );
  assert.ok((await t.play("N", "10d")).valid);
  assert.ok((await t.play("E", "9h")).valid);
  // S follows diamonds: no diamond beats the trump, so any diamond will do.
  assert.ok((await t.play("S", "6d")).valid);
  assert.match(refusal(await t.play("W", "7h")), /beat/);
  assert.ok((await t.play("W", "Ah")).valid);
});

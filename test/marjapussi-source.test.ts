// Expected behaviour comes from Pagat's Marjapussi page
// (https://www.pagat.com/marriage/marjapussi.html), not from the code.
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

test("Ranking A 10 K Q J: the 10 beats the King, so a player who holds it must play it", async () => {
  const t = await table(
    { N: ["Ks", "6c"], E: ["10s", "6s"], S: ["7s", "7c"], W: ["8c", "9c"] },
    "N",
    { canDeclare: false }
  );
  assert.ok((await t.play("N", "Ks")).valid);
  assert.match(refusal(await t.play("E", "6s")), /beat/);
  assert.ok((await t.play("E", "10s")).valid);
});

test("With trumps declared, a player with none of the suit led must play a trump", async () => {
  const t = await table(
    { N: ["Ad", "6c"], E: ["7c", "6h"], S: ["7d", "8c"], W: ["9c", "9d"] },
    "N",
    { canDeclare: false, trumpSuit: "hearts" }
  );
  assert.ok((await t.play("N", "Ad")).valid);
  assert.equal((await t.play("E", "7c")).valid, false);
  assert.ok((await t.play("E", "6h")).valid);
});

test("Without trumps, a player with none of the suit led may play any card", async () => {
  const t = await table(
    { N: ["Ad", "6c"], E: ["7c", "6h"], S: ["7d", "8c"], W: ["9c", "9d"] },
    "N",
    { canDeclare: false }
  );
  assert.ok((await t.play("N", "Ad")).valid);
  assert.ok((await t.play("E", "7c")).valid);
});

test("After asking partner for a marriage, the asker may still ask for a half marriage", async () => {
  const t = await table(
    {
      N: ["Kh", "Qh", "Kc", "Ac", "6s"],
      S: ["Kd", "Qd", "Qc", "7c"],
      E: ["8s", "6h", "7h", "8h"],
      W: ["9s", "9h", "10h", "Jh"],
    },
    "N"
  );
  assert.ok((await t.action("N", "ask-partner-marriage")).valid);
  assert.equal(t.rs.trumpSuit, "diamonds");
  assert.equal(t.rs.broken.N, true);
  assert.ok((await t.play("N", "Ac")).valid);
  assert.ok((await t.play("E", "8s")).valid);
  assert.ok((await t.play("S", "7c")).valid);
  assert.ok((await t.play("W", "9s")).valid);
  assert.ok(t.actions("N").includes("ask-half-clubs"));
  assert.ok((await t.action("N", "ask-half-clubs")).valid);
  assert.deepEqual(t.rs.marriages.at(-1), {
    suit: "clubs",
    team: "NS",
    points: 1,
  });
});

test("After a half marriage is answered yes, both partners may still ask for other halves", async () => {
  const t = await table(
    {
      N: ["Ks", "Kc", "Ac", "6d"],
      S: ["Qs", "Qc", "7c", "7d"],
      E: ["8d", "6h", "7h", "8h"],
      W: ["9d", "9h", "10h", "Jh"],
    },
    "N"
  );
  assert.ok((await t.action("N", "ask-half-spades")).valid);
  assert.equal(t.rs.trumpSuit, "spades");
  assert.ok((await t.play("N", "Ac")).valid);
  assert.ok((await t.play("E", "8d")).valid);
  assert.ok((await t.play("S", "7c")).valid);
  assert.ok((await t.play("W", "9d")).valid);
  assert.ok((await t.action("N", "ask-half-clubs")).valid);
  assert.deepEqual(t.rs.marriages.at(-1), {
    suit: "clubs",
    team: "NS",
    points: 1,
  });
  assert.equal(t.rs.trumpSuit, "spades", "a later marriage keeps trumps");
});

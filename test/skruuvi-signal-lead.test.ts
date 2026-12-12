import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent, GameEvent, GameState } from "../shared/schemas.js";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { legalIntentsForPlayer } = await import("../backend/src/rule-engine.js");
const { stepIntent } = await import("./integration/runner/validate.js");

configureGameData(fsGameData);

interface Rs {
  phase: string;
  dealNumber: number;
  scores: Record<string, number>;
  contract: { doubledBy: string | null } & Record<string, unknown>;
  mainPlayers: { bidder: string; partner: string } | null;
}

const rsOf = (state: GameState) => state.rulesState as Rs;

/** A table of deal 1 (a Kitty deal, dealer N, partners opposite) and its events. */
async function dealOne() {
  const table = {
    state: {
      ...loadAndValidateGameConfig("skruuvi", "SKRUUVI-EXCHANGE"),
      gameId: "skruuvi-exchange",
    } as GameState,
    events: [] as GameEvent[],
    /** Every event each accepted step produced, newest last. */
    steps: [] as GameEvent[][],
  };
  await act(table, "N", "start-game");
  return table;
}

type Table = Awaited<ReturnType<typeof dealOne>>;

async function step(table: Table, intent: ClientIntent) {
  const stepped = await stepIntent(table.state, table.events, intent);
  assert.ok(stepped.valid, `refused: ${JSON.stringify(intent)}`);
  table.events.push(...stepped.engineEvents);
  table.steps.push(stepped.engineEvents as GameEvent[]);
  table.state = stepped.state;
}

const act = (table: Table, playerId: string, action: string) =>
  step(table, { type: "action", gameId: table.state.gameId, playerId, action });

/** Everyone presses Ready while the table waits for it. */
async function allReady(table: Table) {
  while (rsOf(table.state).phase.startsWith("ready-")) {
    const seat = table.state.currentPlayer!;
    await act(table, seat, "ready");
  }
}

/** The current player gives cards, each the one `pick` chooses, while `phase` lasts. */
async function giveWhile(
  table: Table,
  phase: string,
  pick: (cardIds: number[]) => number = (ids) => ids[0]
) {
  while (rsOf(table.state).phase === phase) {
    const seat = table.state.currentPlayer!;
    const moves = legalIntentsForPlayer(table.state, table.events, seat).filter(
      (intent) => intent.type === "move"
    );
    const cardId = pick(
      moves.map((intent) => (intent as { cardId: number }).cardId)
    );
    const move = moves.find(
      (intent) => (intent as { cardId: number }).cardId === cardId
    )!;
    await step(table, { ...move, gameId: table.state.gameId } as ClientIntent);
  }
}

/**
 * N opens 1♠; E outbids at `eastLevel` hearts and everyone passes twice, so
 * E and W are the main players and the kitty goes to E.
 */
async function eastTakesTheKitty(table: Table, eastLevel: number) {
  await act(table, "N", "bid:1:spades");
  await act(table, "E", `bid:${eastLevel}:hearts`);
  for (let i = 0; i < 8; i++) {
    await act(table, table.state.currentPlayer!, "pass");
  }
  await allReady(table);
}

/** E's side passes the cards on and makes no more bids. */
async function mainSidePasses(table: Table) {
  await giveWhile(table, "kitty-bidder-pass4");
  await giveWhile(table, "kitty-partner-distribute3");
  for (let i = 0; i < 4; i++) {
    await act(table, table.state.currentPlayer!, "pass");
  }
}

test("Skruuvi: a main side whose first bid was at level 6 gives the defenders no exchange, however low a defender opened", async () => {
  const table = await dealOne();
  await eastTakesTheKitty(table, 6);
  await mainSidePasses(table);
  assert.equal(rsOf(table.state).phase, "doubling-def-left");
  assert.equal(table.state.currentPlayer, "S");
});

test("Skruuvi: a main side whose first bid was below level 6 lets the defenders exchange a card", async () => {
  const table = await dealOne();
  await eastTakesTheKitty(table, 5);
  await mainSidePasses(table);
  assert.equal(rsOf(table.state).phase, "defender-exchange-out");
  assert.equal(table.state.currentPlayer, "S");
});

test("Skruuvi: a kitty packet of any cards in any order is passed without a fine", async () => {
  const table = await dealOne();
  await eastTakesTheKitty(table, 5);
  const before = table.steps.length;
  // Lowest card id first: suits mixed and ranks rising, as no packet shape is required.
  await giveWhile(table, "kitty-bidder-pass4", (ids) => Math.min(...ids));
  const announced = table.steps
    .slice(before)
    .flat()
    .filter((event) => event.type === "announce");
  assert.deepEqual(announced, []);
  assert.equal(rsOf(table.state).phase, "kitty-partner-distribute3");
  assert.equal("penalties" in rsOf(table.state), false);
});

test("Skruuvi: the opening lead is free, whatever the defenders swapped or doubled", async () => {
  const table = await dealOne();
  await eastTakesTheKitty(table, 5);
  await mainSidePasses(table);
  await giveWhile(table, "defender-exchange-out");
  await giveWhile(table, "defender-exchange-back");
  await act(table, "S", "pass");
  await act(table, "N", "double");
  await act(table, table.state.currentPlayer!, "pass");
  await act(table, table.state.currentPlayer!, "pass");
  await allReady(table);
  assert.equal(rsOf(table.state).phase, "play");
  assert.equal(table.state.currentPlayer, "S");
  assert.equal(rsOf(table.state).contract.doubledBy, "N");
  const swapped = table.state.piles["S-hand"].cardIds;
  // S leads a suit N did not pass, where S holds one.
  const fromN = table.steps
    .flat()
    .filter(
      (event) =>
        event.type === "move-cards" &&
        event.fromPileId === "N-hand" &&
        event.toPileId === "S-hand"
    )
    .flatMap((event) => (event as { cardIds: number[] }).cardIds);
  const signalled = new Set(fromN.map((id) => table.state.cards[id].suit));
  const lead =
    swapped.find((id) => !signalled.has(table.state.cards[id].suit)) ??
    swapped[0];
  const scores = { ...rsOf(table.state).scores };
  await step(table, {
    type: "move",
    gameId: table.state.gameId,
    playerId: "S",
    fromPileId: "S-hand",
    toPileId: "table",
    cardId: lead,
  });
  const announced = table.steps
    .at(-1)!
    .filter((event) => event.type === "announce");
  assert.deepEqual(announced, []);
  assert.deepEqual(rsOf(table.state).scores, scores);
  assert.equal("penalties" in rsOf(table.state), false);
});

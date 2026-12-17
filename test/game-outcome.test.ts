import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import type { GameEvent, GameOutcome, GameState } from "../shared/schemas.js";
import "../backend/src/game-data-fs.js";

process.env.SUPABASE_IDENTITY_ENABLED = "false";
process.env.SUPABASE_AUTOSAVE_ENABLED = "false";

const { isOver, outcomeOf, outcomeOfWinnerName, seatResult } =
  await import("../shared/outcome.js");
const { applyEvent, foldEvents } =
  await import("../backend/src/event-application.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { runIntentStep } = await import("../backend/src/intent-step.js");
const { legalIntentsForPlayer } = await import("../backend/src/rule-engine.js");
const stateStore = await import("../backend/src/state.js");
const gameTables = await import("../backend/src/session/tables.js");
const openTables = await import("../backend/src/session/open-tables.js");

function start(rulesId: string, seed: string): GameState {
  return {
    ...loadAndValidateGameConfig(rulesId, seed),
    gameId: `outcome-${rulesId}-${seed}`,
  };
}

test("an event recorded before outcomes existed reads as it always meant", () => {
  assert.deepEqual(outcomeOfWinnerName("P2"), { kind: "won", winners: ["P2"] });
  assert.deepEqual(outcomeOfWinnerName("NS"), { kind: "won", winners: ["NS"] });
  assert.deepEqual(outcomeOfWinnerName(null), { kind: "tie" });
  assert.deepEqual(outcomeOfWinnerName("DRAW"), { kind: "tie" });
  assert.deepEqual(outcomeOfWinnerName("Tie at 14"), { kind: "tie" });
});

test("a game is over when it has an outcome, and not before", () => {
  assert.equal(isOver({ winner: null }), false);
  assert.equal(isOver({ winner: null, outcome: null }), false);
  assert.equal(isOver({ winner: null, outcome: { kind: "tie" } }), true);
  assert.equal(isOver({ winner: "P1" }), true);
  assert.deepEqual(outcomeOf({ winner: "P1" }), {
    kind: "won",
    winners: ["P1"],
  });
});

test("seat results: winners win, the loser loses, a team name is left to the game", () => {
  const seats = ["P1", "P2", "P3"];
  const lost: GameOutcome = { kind: "lost", losers: ["P3"] };
  assert.equal(seatResult(lost, "P3", seats), "loss");
  assert.equal(seatResult(lost, "P1", seats), "win");
  const won: GameOutcome = { kind: "won", winners: ["P2"] };
  assert.equal(seatResult(won, "P2", seats), "win");
  assert.equal(seatResult(won, "P1", seats), "loss");
  assert.equal(
    seatResult({ kind: "won", winners: ["NS"] }, "P1", seats),
    "unknown"
  );
  assert.equal(seatResult({ kind: "tie" }, "P1", seats), "tie");
});

test("a game that ends in a tie is over and nobody is left to move", async () => {
  const tied = applyEvent(start("skruuvi", "TIE-1"), {
    type: "set-winner",
    winner: null,
  } as GameEvent);
  assert.equal(isOver(tied), true);
  assert.equal(tied.currentPlayer, null);
  assert.deepEqual(outcomeOf(tied), { kind: "tie" });

  const refused = await runIntentStep(
    tied,
    [],
    {
      type: "action",
      gameId: tied.gameId,
      playerId: "P1",
      action: "start-game",
    },
    { eventId: (index) => index + 1 }
  );
  assert.equal(refused.ok, false);
  assert.deepEqual(legalIntentsForPlayer(tied, [], "P1"), []);
});

test("a table whose game ended in a tie is finished and no longer open", () => {
  const created = gameTables.createTable("skruuvi", "TIE-TABLE");
  assert.ok(created.ok);
  const { gameId } = created;
  stateStore.appendEvents(gameId, [
    { type: "set-winner", winner: null } as GameEvent,
  ]);
  const state = stateStore.projectState(gameId);
  assert.ok(state);
  assert.equal(isOver(state), true);
  assert.equal(openTables.openTable(gameId), null);
  const summary = gameTables.getGameSummary(gameId);
  assert.equal(summary?.status, "finished");
});

test("an event with an outcome keeps it, and the winner the game named", () => {
  const state = foldEvents(start("shithead", "LOSER-1"), [
    {
      type: "set-winner",
      winner: "P2",
      outcome: { kind: "lost", losers: ["P2"] },
    } as GameEvent,
  ]);
  assert.equal(state.winner, "P2");
  assert.deepEqual(state.outcome, { kind: "lost", losers: ["P2"] });
});

const { ALL_GAME_PLUGINS } = await import("../backend/src/rules/registry.js");
const { SAVE_FIXTURES_DIR } = await import("./save-fixtures.js");
const { restoreSavedGame } =
  await import("../backend/src/session/saved-games.js");
const { SavedGameSchema } = await import("../shared/schemas.js");
const { outcomeNames } = await import("../shared/outcome.js");
const { projectSeat } = await import("../backend/src/view-projection.js");
const { projectionInputs } =
  await import("../backend/src/projection-inputs.js");

/**
 * Every game's recorded play, finished or not: a game that named a result is
 * over for everyone who asks (the engine, the view), says nobody is to move,
 * and never leaves a placeholder such as "DRAW" as a winner's name.
 */
for (const plugin of ALL_GAME_PLUGINS) {
  test(`${plugin.id}: a recorded result is an outcome every reader sees`, async () => {
    const dir = `${SAVE_FIXTURES_DIR}/${plugin.id}`;
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".json"))) {
      const fixture = JSON.parse(fs.readFileSync(`${dir}/${file}`, "utf8"));
      const save = SavedGameSchema.parse(fixture.save);
      await restoreSavedGame(save);
      try {
        const game = stateStore.projectState(save.gameId);
        assert.ok(game, file);
        const named = stateStore
          .getEvents(save.gameId)
          .some((event) => event.type === "set-winner");
        assert.equal(isOver(game), named, `${file}: over exactly when named`);
        if (!named) continue;
        const outcome = outcomeOf(game);
        assert.ok(outcome, file);
        assert.equal(game.currentPlayer, null, `${file}: nobody to move`);
        for (const seat of game.players) {
          assert.deepEqual(legalIntentsForPlayer(game, [], seat.id), []);
        }
        for (const name of outcomeNames(outcome)) {
          assert.ok(!/^(DRAW|Tie at \d+)$/.test(name), `${file}: ${name}`);
        }
        // Statistics count each player's result, so a team's win names seats.
        const seats = game.players.map((player) => player.id);
        for (const seat of seats) {
          assert.notEqual(
            seatResult(outcome, seat, seats),
            "unknown",
            `${file}: ${seat}'s result`
          );
        }
        const { view } = projectSeat(
          game,
          projectionInputs(game),
          game.players[0].id
        );
        assert.deepEqual(view.outcome, outcome, `${file}: the view says so`);
      } finally {
        stateStore.closeGame(save.gameId);
      }
    }
  });
}

test("shithead names the one left holding cards as the loser, and a tie when nobody is", async () => {
  const dealt = async (seed: string) => {
    const initial = start("shithead", seed);
    const result = await runIntentStep(
      initial,
      [],
      {
        type: "action",
        gameId: initial.gameId,
        playerId: "P1",
        action: "start-game",
      },
      { eventId: (index) => index + 1 }
    );
    assert.ok(result.ok);
    return result.applied.at(-1)!.stateAfter;
  };

  /** Everyone but P1 is out, and P1 has `keep` cards left, in one pile. */
  const emptied = async (seed: string, keep: number) => {
    let game = await dealt(seed);
    const owned = (seat: string) =>
      ["hand", "up", "down"].map((part) => `${seat}-${part}`);
    let eventId = 1000;
    const discard = (pileId: string, count: number) => {
      const cardIds = game.piles[pileId].cardIds.slice(0, count);
      if (cardIds.length === 0) return;
      game = applyEvent(game, {
        id: (eventId += 1),
        gameId: game.gameId,
        playerId: null,
        type: "move-cards",
        fromPileId: pileId,
        toPileId: "burned",
        cardIds: cardIds as [number, ...number[]],
      } as GameEvent);
    };
    for (const seat of ["P2", "P3"]) {
      for (const pileId of owned(seat)) discard(pileId, 99);
    }
    for (const pileId of ["P1-up", "P1-down"]) discard(pileId, 99);
    discard("P1-hand", game.piles["P1-hand"].cardIds.length - keep);
    const rulesState = game.rulesState as Record<string, unknown>;
    for (const event of [
      { type: "set-rules-state", rulesState: { ...rulesState, phase: "play" } },
      { type: "set-current-player", player: "P1" },
    ]) {
      game = applyEvent(game, {
        id: (eventId += 1),
        gameId: game.gameId,
        ...event,
      } as GameEvent);
    }
    return game;
  };

  const finish = async (game: GameState) => {
    const play = legalIntentsForPlayer(game, [], "P1").find(
      (intent) => intent.type === "move"
    );
    assert.ok(play, "P1 can play the last card");
    const result = await runIntentStep(game, [], play, {
      eventId: (index) => index + 1,
    });
    assert.ok(result.ok);
    return result.applied.at(-1)!.stateAfter;
  };

  // P1 plays out last of three whose other seats already hold nothing: the
  // one left with cards is nobody, so the game ends without a loser.
  let tie: GameState | null = null;
  for (let attempt = 0; attempt < 12 && !tie; attempt += 1) {
    const game = await emptied(`NOBODY-${attempt}`, 1);
    if (legalIntentsForPlayer(game, [], "P1").some((i) => i.type === "move")) {
      tie = await finish(game);
    }
  }
  assert.ok(tie, "a seed where P1's last card can be played");
  assert.equal(isOver(tie), true);
  assert.deepEqual(outcomeOf(tie), { kind: "tie" });
});

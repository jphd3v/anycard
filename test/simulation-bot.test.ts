import { isOver } from "../shared/outcome.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent, GameEvent, GameState } from "../shared/schemas.js";
import "../backend/src/game-data-fs.js";

const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { legalIntentsForPlayer } = await import("../backend/src/rule-engine.js");
const { runIntentStep } = await import("../backend/src/intent-step.js");
const { ALL_GAME_PLUGINS } = await import("../backend/src/rules/registry.js");
const { createRandom, stringToSeed } =
  await import("../backend/src/util/random.js");
const { sampleWorld, scoreIntents } =
  await import("../backend/src/ai/simulation-bot.js");

type Table = { state: GameState; events: GameEvent[] };

function newTable(rulesId: string, seed: string): Table {
  return {
    state: { ...loadAndValidateGameConfig(rulesId, seed), gameId: seed },
    events: [],
  };
}

function actor(table: Table) {
  const seats = table.state.currentPlayer
    ? [table.state.currentPlayer]
    : table.state.players.map((player) => player.id);
  for (const seat of seats) {
    const intents = legalIntentsForPlayer(table.state, table.events, seat);
    if (intents.length > 0) return { seat, intents };
  }
  return null;
}

async function play(table: Table, intent: ClientIntent): Promise<Table> {
  const result = await runIntentStep(table.state, table.events, intent, {
    eventId: (index) => table.events.length + index + 1,
  });
  assert.ok(result.ok, `legal intent applies: ${JSON.stringify(intent)}`);
  return {
    state: result.applied.at(-1)?.stateAfter ?? table.state,
    events: [...table.events, ...result.applied.map((a) => a.event)],
  };
}

async function botChoice(
  table: Table,
  seat: string,
  intents: ClientIntent[],
  seed: string
): Promise<ClientIntent> {
  const scores = await scoreIntents({
    ...table,
    seat,
    intents,
    seed,
    budget: { samples: 4, playoutMoves: 200, maxSteps: Infinity },
  });
  const best = Math.max(...scores.map((scored) => scored.score));
  return scores.find((scored) => scored.score === best)!.intent;
}

test("the simulation bot beats random play at briscola", async () => {
  let wins = 0;
  const games = 10;
  for (let game = 0; game < games; game += 1) {
    const random = createRandom(stringToSeed(`random-${game}`));
    let table = newTable("briscola", `SIM-BRISCOLA-${game}`);
    for (let move = 0; move < 200 && !isOver(table.state); move += 1) {
      const next = actor(table);
      assert.ok(next, "someone can act until the game ends");
      const intent =
        next.seat === "P1" && next.intents.length > 1
          ? await botChoice(table, "P1", next.intents, `${game}:${move}`)
          : next.intents[Math.floor(random() * next.intents.length)];
      table = await play(table, intent);
    }
    assert.ok(isOver(table.state), "the game ends");
    if (table.state.winner === "P1") wins += 1;
  }
  // Random play wins about half; with this seed and budget the bot wins 8.
  assert.ok(wins >= 7, `bot won ${wins} of ${games}`);
});

for (const plugin of ALL_GAME_PLUGINS) {
  test(`${plugin.id}: the bot can't use cards its seat can't see`, async () => {
    const random = createRandom(stringToSeed(`walk-${plugin.id}`));
    let table = newTable(plugin.id, `SIM-HIDDEN-${plugin.id}`);
    let checked = 0;
    for (let move = 0; move < 80 && checked < 2; move += 1) {
      if (isOver(table.state)) break;
      const next = actor(table);
      if (!next) break;
      if (next.intents.length > 1 && move >= 6) {
        const scoreOf = async (state: GameState) =>
          (
            await scoreIntents({
              state,
              events: table.events,
              seat: next.seat,
              intents: legalIntentsForPlayer(state, table.events, next.seat),
              seed: "hidden",
              budget: { samples: 2, playoutMoves: 30, maxSteps: Infinity },
            })
          )
            .map((scored) => scored.score)
            .sort();
        const reshuffled = sampleWorld(
          table.state,
          next.seat,
          createRandom(move + 1)
        );
        assert.deepEqual(
          await scoreOf(reshuffled),
          await scoreOf(table.state),
          `move ${move}: where the hidden cards lie changes nothing`
        );
        checked += 1;
      }
      table = await play(
        table,
        next.intents[Math.floor(random() * next.intents.length)]
      );
    }
    assert.ok(checked > 0, "a position with a choice was checked");
  });
}

test("the step budget bounds the search and keeps it repeatable", async () => {
  let table = newTable("briscola", "SIM-BUDGET");
  let next = actor(table);
  while (next && next.intents.length < 2) {
    table = await play(table, next.intents[0]);
    next = actor(table);
  }
  assert.ok(next, "a position with a choice");
  const { seat, intents } = next;
  const score = (maxSteps: number) =>
    scoreIntents({
      ...table,
      seat,
      intents,
      seed: "budget",
      budget: { samples: 16, playoutMoves: 200, maxSteps },
    });

  assert.deepEqual(
    (await score(0)).map((scored) => scored.score),
    intents.map(() => 0.5),
    "nothing tried scores as undecided"
  );
  assert.deepEqual(await score(40), await score(40));
});

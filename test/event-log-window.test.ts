import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import type { GameEvent, GameState } from "../shared/schemas.js";
import "../backend/src/game-data-fs.js";
import { loadAndValidateGameConfig } from "../backend/src/game-config.js";
import { runIntentStep } from "../backend/src/intent-step.js";
import { legalIntentsForPlayer } from "../backend/src/rule-engine.js";
import { scoreIntents } from "../backend/src/ai/simulation-bot.js";
import {
  logCount,
  trimLogTail,
  type EventLog,
  type LogWindow,
} from "../backend/src/event-log.js";
import {
  eventStateSlice,
  projectChange,
} from "../backend/src/view-projection.js";
import { SPECTATOR_VIEW_ID } from "../backend/src/view-ids.js";
import { SAVE_FIXTURES_DIR, type SaveFixture } from "./save-fixtures.js";

const BUDGET = { samples: 2, playoutMoves: 30, maxSteps: 60 };

function fixtures(): SaveFixture[] {
  return fs.readdirSync(SAVE_FIXTURES_DIR).flatMap((rulesId) =>
    fs
      .readdirSync(path.join(SAVE_FIXTURES_DIR, rulesId))
      .filter((file) => file.endsWith(".json"))
      .map(
        (file) =>
          JSON.parse(
            fs.readFileSync(path.join(SAVE_FIXTURES_DIR, rulesId, file), "utf8")
          ) as SaveFixture
      )
  );
}

for (const { save } of fixtures()) {
  test(`${save.rulesId}: a trimmed log window plays like the whole log`, async () => {
    let state: GameState = {
      ...loadAndValidateGameConfig(save.rulesId, save.seed),
      gameId: save.gameId,
    };
    state.players = state.players.map((player) => ({
      ...player,
      bot: save.bots.includes(player.id),
    }));
    const full: GameEvent[] = [];
    let window: LogWindow = { count: 0, tail: [] };
    const viewers = [
      ...state.players.map((player) => player.id),
      SPECTATOR_VIEW_ID,
    ];
    const botChecks = new Set(
      [1, 2, 3].map((part) => Math.floor((save.moves.length * part) / 4))
    );

    for (const [index, move] of save.moves.entries()) {
      const seat = state.currentPlayer;
      if (botChecks.has(index) && seat) {
        const scored = (events: EventLog) =>
          scoreIntents({
            state,
            events,
            seat,
            intents: legalIntentsForPlayer(state, events, seat),
            seed: `${save.seed}:${index}`,
            budget: BUDGET,
          });
        assert.deepEqual(
          await scored(window),
          await scored(full),
          `bot at move ${index}`
        );
      }

      const intent = { ...move, gameId: save.gameId };
      const step = (log: EventLog) =>
        runIntentStep(state, log, intent, {
          eventId: (offset) => logCount(log) + offset + 1,
        });
      const [fromFull, fromWindow] = [await step(full), await step(window)];
      assert.deepEqual(fromWindow, fromFull, `move ${index}`);
      if (!fromFull.ok) assert.fail(`move ${index} refused`);

      const events = fromFull.applied.map((entry) => entry.event);
      full.push(...events);
      window = {
        count: window.count + events.length,
        tail: trimLogTail([...window.tail, ...events]),
      };
      state = fromFull.applied.at(-1)?.stateAfter ?? state;

      const inputs = (log: EventLog) => ({
        events: log,
        viewSalt: "salt",
        showActionsToAll: false,
      });
      const engineEvents = fromFull.applied.map((entry) => entry.engineEvent);
      const wholeStates = fromFull.applied.map((entry) => entry.stateAfter);
      const fromWhole = projectChange(state, inputs(full), {
        events: engineEvents,
        statesAfter: wholeStates,
      });
      const fromSlices = projectChange(state, inputs(window), {
        events: engineEvents,
        statesAfter: engineEvents.map((event, at) =>
          eventStateSlice(event, wholeStates[at])
        ),
      });
      for (const viewerId of viewers) {
        const seatId = viewerId === SPECTATOR_VIEW_ID ? undefined : viewerId;
        assert.deepEqual(
          fromSlices.forViewer({ viewerId, seatId }),
          fromWhole.forViewer({ viewerId, seatId }),
          `view for ${viewerId} after move ${index}`
        );
      }
    }
    assert.ok(window.tail.length < full.length || full.length <= 10);
  });
}

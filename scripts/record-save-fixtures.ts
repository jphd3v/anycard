/**
 * Records a save fixture for each game named: on the offline table, bots play
 * every seat from a fixed seed, the script starting each deal, until
 * the game ends or MAX_MOVES moves are made. The save, with what replaying it
 * gives, is written to test/fixtures/saves/<rulesId>/<seed>.json.
 *
 *   npm run fixtures:record -- briscola canasta
 *
 * An existing fixture is never overwritten: once committed it is how old
 * games replay (docs/agents/verification.md, "Save fixtures").
 *
 * `<rulesId>:people` records without bots, for a game whose bots can't
 * finish a recording: the script plays every seat, taking a legal move picked from
 * the move number and dropping moves that undo the seat's last one.
 */
import { isOver } from "../shared/outcome.js";
import fs from "node:fs";
import prettier from "prettier";
import { SavedGameSchema, type SavedGame } from "../shared/schemas.js";
import { configureGameData, fsGameData, pause } from "./bot-saves.js";
import {
  replayFixture,
  SAVE_FIXTURES_DIR,
  type SaveFixture,
} from "../test/save-fixtures.js";

const { createLocalTable } =
  await import("../frontend/src/worker/localTable.js");
const { closeGame, getEvents, projectState, setSeatBot } =
  await import("../backend/src/state.js");
const { maybeScheduleAiTurn } =
  await import("../backend/src/ai/ai-scheduler.js");
const tables = await import("../backend/src/session/tables.js");
const { replayMoves, submitIntent } =
  await import("../backend/src/session/intent-pipeline.js");
const { savedGameOf } = await import("../backend/src/session/saved-games.js");
const { legalIntentsForPlayer } = await import("../backend/src/rule-engine.js");
const { withoutUndos } = await import("../backend/src/ai/undo.js");

const MAX_MOVES = 300;
const DEADLINE_MS = 15 * 60_000;

async function play(rulesId: string, seed: string): Promise<SavedGame> {
  let latest: SavedGame | null = null;
  let gameId = "";
  const table = createLocalTable(
    (name, payload) => {
      if (name === "game:start:success")
        gameId = (payload as { gameId: string }).gameId;
    },
    {
      saves: {
        get: async () => undefined,
        put: async (save) => {
          latest = save;
        },
        keep: async () => {},
      },
    }
  );
  table.command("game:start", [rulesId, seed]);
  while (!gameId) await pause(20);
  const me = projectState(gameId)!.players[0].id;
  table.command("game:join", [{ gameId, playerId: me }]);
  // Commands keep one seat for a person; a recording needs none.
  for (const player of projectState(gameId)!.players)
    setSeatBot(gameId, player.id, true);
  maybeScheduleAiTurn(gameId);
  const deadline = Date.now() + DEADLINE_MS;
  const current = () => latest as SavedGame | null;
  const made = () => current()?.moves.length ?? 0;
  while (!current()?.finished && made() < MAX_MOVES && Date.now() < deadline) {
    const game = projectState(gameId)!;
    // Bots never start a deal; when that is all anyone can do, the seat that
    // may start it does, as a person would.
    const legal = isOver(game)
      ? []
      : game.players.flatMap((p) =>
          legalIntentsForPlayer(game, getEvents(gameId), p.id)
        );
    const isStart = (intent: (typeof legal)[number]) =>
      intent.type === "action" && intent.action === "start-game";
    // A recording that can't go on is not a fixture: stop instead of saving it.
    if (!isOver(game) && legal.length === 0)
      throw new Error(`${rulesId}: no seat can move after ${made()} moves`);
    if (legal.length > 0 && legal.every(isStart)) {
      const started = await submitIntent({ ...legal[0], gameId });
      if (!started.ok)
        throw new Error(`${rulesId}: ${JSON.stringify(started)}`);
    }
    await pause(50);
  }
  closeGame(gameId);
  if (!current()) throw new Error(`${rulesId}: no moves were made`);
  return SavedGameSchema.parse(current());
}

async function playPeople(rulesId: string, seed: string): Promise<SavedGame> {
  const created = tables.createTable(rulesId, seed);
  if (!created.ok) throw new Error(`${rulesId}: the game did not start`);
  const { gameId } = created;
  for (let move = 0; move < MAX_MOVES; move += 1) {
    const game = projectState(gameId)!;
    if (isOver(game)) break;
    const seats = [
      ...game.players.filter((p) => p.id === game.currentPlayer),
      ...game.players.filter((p) => p.id !== game.currentPlayer),
    ];
    const events = getEvents(gameId);
    const turn = seats
      .map((p) => ({
        seat: p.id,
        legal: withoutUndos(
          legalIntentsForPlayer(game, events, p.id),
          events,
          p.id,
          (intent) => intent
        ),
      }))
      .find(({ legal }) => legal.length > 0);
    if (!turn) break;
    const pick = turn.legal[(move * 7919) % turn.legal.length];
    const { refused } = await replayMoves(gameId, [{ ...pick, gameId }]);
    if (refused) throw new Error(`${rulesId}: ${refused}`);
  }
  const save = savedGameOf(gameId);
  closeGame(gameId);
  if (!save) throw new Error(`${rulesId}: no moves were made`);
  return save;
}

const games = process.argv.slice(2);
if (games.length === 0) {
  console.error("Usage: npm run fixtures:record -- <rulesId>[:people] ...");
  process.exit(1);
}

configureGameData(fsGameData);
for (const arg of games) {
  const [rulesId, mode] = arg.split(":");
  const seed = `FIXTURE-${rulesId}-1`;
  const file = `${SAVE_FIXTURES_DIR}/${rulesId}/${seed}.json`;
  if (fs.existsSync(file)) {
    console.error(`${file} exists; fixtures are never re-recorded`);
    process.exit(1);
  }
  const save =
    mode === "people"
      ? await playPeople(rulesId, seed)
      : await play(rulesId, seed);
  const { applied, refused, final } = await replayFixture(save);
  if (refused !== undefined || applied !== save.moves.length) {
    throw new Error(
      `${rulesId}: only ${applied} of ${save.moves.length} moves replay (${refused})`
    );
  }
  const fixture: SaveFixture = { save, applied, final };
  fs.mkdirSync(`${SAVE_FIXTURES_DIR}/${rulesId}`, { recursive: true });
  // Formatted as the format check wants it, since a fixture is never edited.
  const text = await prettier.format(JSON.stringify(fixture), {
    ...(await prettier.resolveConfig(file)),
    filepath: file,
  });
  fs.writeFileSync(file, text, { flag: "wx" });
  console.log(
    `${file}: ${applied} moves${final.winner ? `, won by ${final.winner}` : ""}`
  );
}
// Engine timers (bot pacing) may outlive the closed games.
process.exit(0);

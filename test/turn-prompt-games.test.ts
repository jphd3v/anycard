import { isOver } from "../shared/outcome.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import type { ClientIntent, GameLayout, GameView } from "../shared/schemas.js";

// Session modules read configuration on import; keep identity and saves off.
process.env.SUPABASE_IDENTITY_ENABLED = "false";
process.env.SUPABASE_AUTOSAVE_ENABLED = "false";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const state = await import("../backend/src/state.js");
const tables = await import("../backend/src/session/tables.js");
const presence = await import("../backend/src/session/presence.js");
const pipeline = await import("../backend/src/session/intent-pipeline.js");
const tableActions = await import("../backend/src/session/table-actions.js");
const projection = await import("../backend/src/session/viewer-projection.js");
const { ALL_GAME_PLUGINS } = await import("../backend/src/rules/registry.js");
const { turnPrompt } = await import("../frontend/src/table/turnPrompt.js");

/**
 * Every game's turn prompt names piles in words. Each registered game is
 * played from its start, every seat playing its first legal move that is not
 * a pass, and after each move every seat's prompt, with either layout, must
 * not contain a pile's id: a pile the rules and layout leave unnamed is named
 * from its role.
 */

const MAX_MOVES = 40;
const SEED = "TURN-PROMPT-NAMES";

configureGameData(fsGameData);

const isPass = (intent: ClientIntent) =>
  intent.type === "action" && /pass/i.test(intent.action);

/**
 * The view and layout with every pile id replaced by a marker, so an id that
 * reaches the prompt shows even when it is an ordinary word ("table").
 */
function markPileIds(
  view: GameView,
  layout: GameLayout
): [GameView, GameLayout] {
  const marks = new Map(
    view.piles.map((pile, i) => [pile.id, `PILE${i}ID`] as const)
  );
  const mark = (id: string) => marks.get(id) ?? id;
  return [
    {
      ...view,
      piles: view.piles.map((pile) => ({
        ...pile,
        id: mark(pile.id),
        ...(pile.label === pile.id ? { label: mark(pile.id) } : {}),
      })),
      legalIntents: view.legalIntents?.map((intent) =>
        intent.type === "move"
          ? {
              ...intent,
              fromPileId: mark(intent.fromPileId),
              toPileId: mark(intent.toPileId),
            }
          : intent
      ),
    },
    {
      ...layout,
      pileStyles: Object.fromEntries(
        Object.entries(layout.pileStyles ?? {}).map(([id, style]) => [
          mark(id),
          style,
        ])
      ),
    },
  ];
}

function layoutsOf(rulesId: string): GameLayout[] {
  return ["landscape", "portrait"]
    .map(
      (orientation) => `rules/${rulesId}/${rulesId}.layout-${orientation}.json`
    )
    .filter((file) => fs.existsSync(file))
    .map((file) => JSON.parse(fs.readFileSync(file, "utf8")) as GameLayout);
}

for (const plugin of ALL_GAME_PLUGINS) {
  const rulesId = plugin.id;
  test(`${rulesId}: turn prompts name piles in words`, async () => {
    const layouts = layoutsOf(rulesId);
    const created = tables.createTable(rulesId, SEED);
    assert.ok(created.ok);
    const { gameId } = created;
    const seats = created.state.players.map((player) => player.id);
    const connection = (seat: string) => `prompt-${rulesId}-${seat}`;
    for (const seat of seats) {
      presence.enter(connection(seat), { gameId, playerId: seat });
    }
    try {
      for (let made = 0; made <= MAX_MOVES; made++) {
        const game = state.projectState(gameId)!;
        const update = projection.projectUpdate(game);
        const views = seats.map(
          (seat) => update.forViewer({ gameId, playerId: seat }) as GameView
        );
        for (const [i, view] of views.entries()) {
          for (const layout of layouts) {
            const [marked, markedLayout] = markPileIds(view, layout);
            const prompt = turnPrompt(marked, seats[i], markedLayout) ?? "";
            assert.doesNotMatch(
              prompt,
              /PILE\d+ID/,
              `${rulesId}, ${seats[i]} after ${made} moves: "${prompt}"`
            );
          }
        }
        if (isOver(game)) break;
        const seat = [
          ...seats.filter((s) => s === game.currentPlayer),
          ...seats.filter((s) => s !== game.currentPlayer),
        ].find((s) => (views[seats.indexOf(s)].legalIntents ?? []).length > 0);
        if (!seat) break;
        const legal = views[seats.indexOf(seat)].legalIntents!;
        const intent =
          legal.find((candidate) => !isPass(candidate)) ?? legal[0];
        const outcome = await pipeline.submitIntent(
          intent,
          tableActions.intentAuthorizer(connection(seat))
        );
        assert.ok(outcome.ok, `${rulesId}: ${JSON.stringify(outcome)}`);
      }
    } finally {
      state.closeGame(gameId);
    }
  });
}

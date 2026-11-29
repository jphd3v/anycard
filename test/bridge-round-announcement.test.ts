import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent, GameEvent, GameState } from "../shared/schemas.js";
import { english } from "../shared/phrase.js";
import { configureGameData } from "../backend/src/game-data.js";
import { fsGameData } from "../backend/src/game-data-fs.js";
import { loadAndValidateGameConfig } from "../backend/src/game-config.js";
import { bridgePlugin } from "../backend/src/rules/impl/bridge.js";
import {
  legalIntentsForPlayer,
  stepIntent,
} from "./integration/runner/validate.js";

configureGameData(fsGameData);
for (const mode of ["pass-out", "played"] as const) {
  test(`Bridge ${mode} round retains its result without a screen announcement`, async () => {
    let state: GameState = {
      ...loadAndValidateGameConfig("bridge", `ROUND-${mode}`),
      gameId: "round",
    };
    const initial = state;
    const events: GameEvent[] = [];
    for (let i = 0; i < 300; i++) {
      const player = state.currentPlayer ?? state.players[0].id;
      const legal = legalIntentsForPlayer(state, events, player);
      const intent: ClientIntent | undefined =
        mode === "pass-out"
          ? legal.find(
              (candidate) =>
                candidate.type === "action" &&
                candidate.action === (i === 0 ? "start-game" : "pass")
            )
          : legal[0];
      assert.ok(intent);
      const result = await stepIntent(state, events, intent);
      assert.ok(result.valid);
      events.push(...result.engineEvents);
      state = result.state;
      const rules = state.rulesState as {
        dealNumber: number;
        hasDealt: boolean;
        recap: import("../shared/phrase.js").Text[];
      };
      if (rules.dealNumber === 2 && !rules.hasDealt) {
        assert.ok(
          rules.recap.some((text) => english(text).includes("Hand 1:"))
        );
        const log = bridgePlugin.ruleModule.formatGameLog?.(
          initial,
          events,
          []
        );
        assert.ok(
          log?.some((entry) => english(entry.message).includes("Hand 1:"))
        );
        assert.equal(
          result.engineEvents.some(
            (e) => e.type === "announce" && e.anchor?.type === "screen"
          ),
          false
        );
        return;
      }
    }
    assert.fail("round did not end");
  });
}

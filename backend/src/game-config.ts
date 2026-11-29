import type { GameState, GameLayout } from "../../shared/schemas.js";
import { GameStateSchema, GameLayoutSchema } from "../../shared/schemas.js";
import { applyShuffleToState } from "./shuffler.js";
import { loadGameMeta } from "./game-meta.js";
import { readRulesFile } from "./game-data.js";
import { GAME_PLUGINS } from "./rules/registry.js";

function validateRulesId(rulesId: string) {
  // First check format - only allow alphanumeric and hyphens
  if (!/^[a-z0-9-]+$/.test(rulesId)) {
    throw new Error(`Invalid rulesId format: ${rulesId}`);
  }

  // Then check if the rulesId is known
  if (!GAME_PLUGINS[rulesId]) {
    throw new Error(`Unknown rulesId: ${rulesId}`);
  }
}

export function loadInitialState(rulesId: string): GameState {
  validateRulesId(rulesId);

  const raw = readRulesFile(rulesId, `${rulesId}.initial-state.json`);
  if (raw === undefined) {
    throw new Error(`Initial state not found for rulesId ${rulesId}`);
  }
  const json = JSON.parse(raw);
  const meta = loadGameMeta(rulesId);
  const withDefaults = {
    ...json,
    gameId: json.gameId ?? "__TEMPLATE__",
    rulesId,
    gameName: json.gameName ?? meta.gameName,
    players: Array.isArray(json.players) ? json.players : [],
  };
  const parsed = GameStateSchema.parse(withDefaults);
  return parsed;
}

/** A layout of the game, or undefined when the game has none for that orientation. */
export function loadOptionalLayout(
  rulesId: string,
  orientation: "landscape" | "portrait"
): GameLayout | undefined {
  validateRulesId(rulesId);
  const raw = readRulesFile(rulesId, `${rulesId}.layout-${orientation}.json`);
  return raw === undefined
    ? undefined
    : GameLayoutSchema.parse(JSON.parse(raw));
}

/** The landscape layout, which every game must have. */
export function loadLayout(rulesId: string): GameLayout {
  const layout = loadOptionalLayout(rulesId, "landscape");
  if (!layout) {
    throw new Error(
      `Layout file not found for rulesId ${rulesId}. ${rulesId}.layout-landscape.json must exist and validate against GameLayoutSchema.`
    );
  }
  return layout;
}

// Update signature to accept seed
export function loadAndValidateGameConfig(
  rulesId: string,
  seed?: string
): GameState {
  const initialState = loadInitialState(rulesId);
  const shuffleSeed =
    seed?.trim() || initialState.seed?.trim() || Date.now().toString(36);

  let layout: GameLayout;

  try {
    layout = loadLayout(rulesId);
  } catch (err) {
    const details = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Layout validation failed for rulesId ${rulesId}: ${details}`
    );
  }

  // Collect all pile IDs from initial state
  const initialStatePileIds = new Set(Object.keys(initialState.piles));

  // Collect all pile IDs referenced in layout
  const layoutPileIds = new Set<string>();
  for (const zone of layout.zones ?? []) {
    for (const pileId of zone.piles ?? []) {
      layoutPileIds.add(pileId);
    }
  }

  // Check if any layout pile IDs are missing from initial state
  const missingPileIds: string[] = [];
  for (const pileId of layoutPileIds) {
    if (!initialStatePileIds.has(pileId)) {
      missingPileIds.push(pileId);
    }
  }

  if (missingPileIds.length > 0) {
    const message = `Layout refers to piles [${missingPileIds.join(
      ", "
    )}] which are not defined in initial-state.piles`;

    throw new Error(message);
  }

  // Apply shuffle before returning
  return applyShuffleToState(initialState, shuffleSeed);
}

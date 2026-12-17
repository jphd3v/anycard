import type { ClientIntent, GameState } from "../../shared/schemas.js";
import { sha256 } from "./util/sha256.js";

/**
 * The viewer key of the public view: what anyone at the table may see, with
 * no seat's hidden cards. Public move labels and lobby watchers use it.
 */
export const SPECTATOR_VIEW_ID = "__spectator__";

export function toViewCardId(
  engineCardId: number,
  viewSalt: string,
  viewerKey: string
): number {
  const hash = sha256(`${viewSalt}|${viewerKey}|${engineCardId}`);
  // 48 bits; safe integer < 2^53
  const id = hash.slice(0, 6).reduce((acc, byte) => acc * 256 + byte, 0);
  return 1_000_000 + id;
}

/** `intent` with its engine card ids replaced by `viewerKey`'s view ids. */
export function toViewIntent(
  intent: ClientIntent,
  viewSalt: string,
  viewerKey: string
): ClientIntent {
  if (intent.type !== "move") return intent;
  if (intent.cardId !== undefined) {
    return {
      ...intent,
      cardId: toViewCardId(intent.cardId, viewSalt, viewerKey),
    };
  }
  if (intent.cardIds !== undefined) {
    return {
      ...intent,
      cardIds: intent.cardIds.map((id) =>
        toViewCardId(id, viewSalt, viewerKey)
      ),
    };
  }
  return intent;
}

export function resolveEngineCardId(
  viewCardId: number,
  viewSalt: string,
  viewerKey: string,
  state: GameState
): number | null {
  for (const key of Object.keys(state.cards)) {
    const engineCardId = Number(key);
    if (!Number.isInteger(engineCardId)) {
      continue;
    }
    if (toViewCardId(engineCardId, viewSalt, viewerKey) === viewCardId) {
      return engineCardId;
    }
  }
  return null;
}

/**
 * The intent with the acting seat's view card ids replaced by engine card ids;
 * null when a card id names no card that seat can see.
 */
export function toEngineIntent(
  state: GameState,
  intent: ClientIntent,
  viewSalt: string
): ClientIntent | null {
  if (intent.type !== "move") return intent;
  const toEngine = (viewCardId: number) =>
    resolveEngineCardId(viewCardId, viewSalt, intent.playerId, state);
  const targetIndex =
    typeof intent.targetIndex === "number"
      ? { targetIndex: intent.targetIndex }
      : {};
  const base = {
    type: "move" as const,
    gameId: intent.gameId,
    playerId: intent.playerId,
    fromPileId: intent.fromPileId,
    toPileId: intent.toPileId,
    ...targetIndex,
  };

  if (intent.cardIds && intent.cardIds.length > 0) {
    const engineCardIds: number[] = [];
    for (const viewCardId of intent.cardIds) {
      const engineCardId = toEngine(viewCardId);
      if (engineCardId == null) return null;
      engineCardIds.push(engineCardId);
    }
    return { ...base, cardIds: engineCardIds };
  }
  if (intent.cardId !== undefined) {
    const engineCardId = toEngine(intent.cardId);
    if (engineCardId == null) return null;
    return { ...base, cardId: engineCardId };
  }
  return intent;
}

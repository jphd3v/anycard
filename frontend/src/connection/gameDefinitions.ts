import type {
  GameDefinitionAck,
  GameTranslations,
} from "../../../shared/schemas";
import { addGameTranslations } from "../i18n/gameText";
import { serverConnection } from "./connection";

export type GameDefinition = Extract<GameDefinitionAck, { ok: true }>;

const definitions = new Map<string, Promise<GameDefinition | null>>();

/**
 * One game's metadata, layouts and rules, requested once per page load and
 * shared by every view that needs them. Resolves to null for a game the
 * server does not know; a failed request is dropped so the next call retries.
 */
export function getGameDefinition(
  rulesId: string
): Promise<GameDefinition | null> {
  const cached = definitions.get(rulesId);
  if (cached) return cached;
  const pending = serverConnection
    .request("game:definition", { rulesId })
    .then((ack) => {
      if (!ack.ok) return null;
      addGameTranslations(rulesId, ack.translations);
      return ack;
    });
  pending.catch(() => definitions.delete(rulesId));
  definitions.set(rulesId, pending);
  return pending;
}

/** Keeps the words a game brings with the catalog (name, tagline, category). */
export function registerCatalogTranslations(
  games: { id: string; translations?: GameTranslations }[]
): void {
  for (const game of games) addGameTranslations(game.id, game.translations);
}

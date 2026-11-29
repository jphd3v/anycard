import type {
  GameCatalogEntry,
  GameDefinitionAck,
  GameTranslations,
} from "../../shared/schemas.js";

type GameDefinition = Extract<GameDefinitionAck, { ok: true }>;
import {
  loadInitialState,
  loadLayout,
  loadOptionalLayout,
} from "./game-config.js";
import { readRulesFile } from "./game-data.js";
import { loadGameMeta } from "./game-meta.js";
import { pileRole } from "./pile-role.js";
import { ALL_GAME_PLUGINS } from "./rules/registry.js";
import { TRANSLATED_LANGUAGES } from "../../shared/phrase.js";

/**
 * The game's tables for other languages, `rules/<rulesId>/<rulesId>.<lang>.json`,
 * narrowed to `keys` when given.
 */
function loadTranslations(
  rulesId: string,
  keys?: readonly (string | undefined)[]
): GameTranslations {
  const translations: GameTranslations = {};
  for (const language of TRANSLATED_LANGUAGES) {
    const file = readRulesFile(rulesId, `${rulesId}.${language}.json`);
    if (!file) continue;
    const table = JSON.parse(file) as Record<string, string>;
    translations[language] = keys
      ? Object.fromEntries(
          keys.flatMap((key) =>
            key !== undefined && key in table ? [[key, table[key]]] : []
          )
        )
      : table;
  }
  return translations;
}

function loadTranslatedRules(rulesId: string): Record<string, string> {
  return Object.fromEntries(
    TRANSLATED_LANGUAGES.flatMap((language) => {
      const markdown = readRulesFile(
        rulesId,
        `${rulesId}.rules.${language}.md`
      );
      return markdown ? [[language, markdown]] : [];
    })
  );
}

/** The catalog answered for `games:list`. */
export function listGames(): GameCatalogEntry[] {
  return ALL_GAME_PLUGINS.map((plugin) => {
    const meta = loadGameMeta(plugin.id);
    return {
      id: plugin.id,
      name: meta.gameName,
      description: meta.description ?? "",
      tagline: meta.tagline,
      players: meta.players,
      category: meta.category,
      translations: loadTranslations(plugin.id, [
        meta.gameName,
        meta.tagline,
        meta.description,
        meta.category,
      ]),
    };
  });
}

/** One game's metadata, layouts and rules, answered for `game:definition`. */
export function loadGameDefinition(rulesId: string): GameDefinitionAck {
  if (!ALL_GAME_PLUGINS.some((plugin) => plugin.id === rulesId)) {
    return { ok: false, message: `Unknown game: ${rulesId}` };
  }
  const meta = loadGameMeta(rulesId);
  return {
    ok: true,
    rulesId,
    meta: {
      rulesId,
      gameName: meta.gameName,
      description: meta.description,
      players: meta.players,
      category: meta.category,
      supportsActions: meta.supportsActions,
      winnerLabel: meta.winnerLabel,
    },
    layouts: {
      landscape: loadLayout(rulesId),
      portrait: loadOptionalLayout(rulesId, "portrait"),
    },
    rulesMarkdown: readRulesFile(rulesId, `${rulesId}.rules.md`) ?? null,
    translatedRules: loadTranslatedRules(rulesId),
    translations: loadTranslations(rulesId),
    ...seatsOf(rulesId),
  };
}

function seatsOf(rulesId: string): Pick<GameDefinition, "seats" | "teams"> {
  const state = loadInitialState(rulesId);
  const teams = new Map<string, string[]>();
  for (const team of state.teams ?? []) {
    teams.set([...team].sort().join(" "), team);
  }
  for (const pile of Object.values(state.piles)) {
    if (pile.team && pile.team.length > 1) {
      teams.set([...pile.team].sort().join(" "), pile.team);
    }
  }
  return {
    seats: state.players.map((seat) => {
      const owned = Object.entries(state.piles).filter(
        ([, pile]) => pile.ownerId === seat.id
      );
      return {
        id: seat.id,
        name: seat.name ?? seat.id,
        piles: [
          ...owned.filter(([, pile]) => pileRole(pile) === "hand"),
          ...owned.filter(([, pile]) => pileRole(pile) !== "hand"),
        ].map(([id]) => id),
      };
    }),
    teams: [...teams.values()],
  };
}

import { useState, type ReactNode } from "react";
import { useAtom } from "jotai";
import { favoriteGamesAtom, type AvailableGame } from "../../state";
import { t } from "../../i18n";
import { gameWords } from "../../i18n/gameText";

type Filter = {
  players: number | null;
  type: string | null;
  favorites: boolean;
};

const typeOf = (game: AvailableGame) => game.category ?? "";
const playersOf = (game: AvailableGame) => game.players ?? 2;

/** The chips' choices, from the games themselves: counts up, types by size. */
function choices(games: AvailableGame[]) {
  const players = [...new Set(games.map(playersOf))].sort((a, b) => a - b);
  const sizes = new Map<string, number>();
  for (const game of games) {
    const type = typeOf(game);
    if (type) sizes.set(type, (sizes.get(type) ?? 0) + 1);
  }
  const types = [...sizes.keys()].sort(
    (a, b) => sizes.get(b)! - sizes.get(a)! || a.localeCompare(b)
  );
  const labels = new Map<string, string>();
  for (const game of games) {
    const type = typeOf(game);
    if (type && !labels.has(type)) labels.set(type, gameWords(game.id, type));
  }
  return { players, types, labels };
}

function StarIcon({ on }: { on: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={`favorite-star-icon${on ? " is-on" : ""}`}
      aria-hidden="true"
    >
      <path d="M12 2.8l2.86 5.8 6.4.93-4.63 4.51 1.09 6.38L12 17.4l-5.72 3.01 1.09-6.38L2.74 9.53l6.4-.93L12 2.8z" />
    </svg>
  );
}

function Chip({
  label,
  on,
  onToggle,
  testId,
  icon,
  count,
}: {
  label: string;
  on: boolean;
  onToggle: () => void;
  testId: string;
  icon?: ReactNode;
  count?: number;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      data-testid={testId}
      onClick={onToggle}
      className="filter-chip"
    >
      {icon}
      {label}
      {count !== undefined && (
        <span className="filter-chip-count">{count}</span>
      )}
    </button>
  );
}

/**
 * Every game, narrowed by the number of players and the type of game. The
 * count always says how many games a filter leaves out.
 */
export function GameList({
  games,
  isLoading,
  onSelect,
  onRetry,
}: {
  games: AvailableGame[];
  isLoading: boolean;
  onSelect: (game: AvailableGame) => void;
  onRetry: () => void;
}) {
  const [filter, setFilter] = useState<Filter>({
    players: null,
    type: null,
    favorites: false,
  });
  const [favorites, setFavorites] = useAtom(favoriteGamesAtom);
  /** The game just starred, so its star pops once and not on every load. */
  const [popped, setPopped] = useState<string | null>(null);

  if (isLoading && games.length === 0) {
    return (
      <div
        role="status"
        aria-label={t("Games")}
        aria-busy="true"
        className="flex justify-center py-10"
      >
        <div className="spinner h-7 w-7 border-2" />
      </div>
    );
  }
  if (games.length === 0) {
    return (
      <div className="menu-card flex flex-col items-center gap-3 px-6 py-10 text-center">
        <p className="text-ink-muted">{t("No games have loaded.")}</p>
        <button
          type="button"
          onClick={onRetry}
          className="button-base button-secondary min-h-11 px-4 text-[0.9375rem]"
        >
          {t("Try again")}
        </button>
      </div>
    );
  }

  const { players, types, labels } = choices(games);
  const favoriteCount = games.filter((game) =>
    favorites.includes(game.id)
  ).length;
  // With nothing starred the filter has nothing to show, so it is off.
  const onlyFavorites = filter.favorites && favoriteCount > 0;
  const shown = games.filter(
    (game) =>
      (filter.players === null || playersOf(game) === filter.players) &&
      (filter.type === null || typeOf(game) === filter.type) &&
      (!onlyFavorites || favorites.includes(game.id))
  );
  const toggleFavorite = (id: string) => {
    setPopped(favorites.includes(id) ? null : id);
    setFavorites((current) =>
      current.includes(id)
        ? current.filter((other) => other !== id)
        : [...current, id]
    );
  };
  const filtered =
    filter.players !== null || filter.type !== null || onlyFavorites;

  const resultCount = (
    <p
      className={
        shown.length
          ? "games-shown"
          : "flex flex-col items-center gap-2 text-ink-muted"
      }
      aria-live="polite"
      data-testid="games-shown"
    >
      {filtered
        ? t("Showing {shown} of {n} games", {
            shown: shown.length,
            n: games.length,
          })
        : t("{n} games", { n: games.length })}
      {filtered && (
        <button
          type="button"
          data-testid="filter-clear"
          onClick={() =>
            setFilter({ players: null, type: null, favorites: false })
          }
          className={
            shown.length
              ? "min-h-11 px-1 font-semibold text-[var(--turn-gold)]"
              : "menu-button-gold"
          }
        >
          {t("Show all")}
        </button>
      )}
    </p>
  );

  return (
    <section
      aria-labelledby="games-heading"
      className="catalogue"
      data-testid="game-list"
    >
      <div className="catalogue-head">
        <h2 id="games-heading" className="home-section-title">
          {t("Games")}
        </h2>
        {favoriteCount > 0 && (
          <Chip
            label={t("Favorites")}
            count={favoriteCount}
            icon={<StarIcon on={onlyFavorites} />}
            on={onlyFavorites}
            testId="filter-favorites"
            onToggle={() =>
              setFilter((f) => ({ ...f, favorites: !f.favorites }))
            }
          />
        )}
        {shown.length > 0 && resultCount}
      </div>
      <div className="catalogue-filters">
        <div
          className="filter-row filter-players"
          role="group"
          aria-label={t("Number of players")}
        >
          {players.map((count) => (
            <Chip
              key={count}
              label={t("{n} players", { n: count })}
              on={filter.players === count}
              testId={`filter-players:${count}`}
              onToggle={() =>
                setFilter((f) => ({
                  ...f,
                  players: f.players === count ? null : count,
                }))
              }
            />
          ))}
        </div>
        <div className="filter-row" role="group" aria-label={t("Type of game")}>
          {types.map((type) => (
            <Chip
              key={type}
              label={labels.get(type) ?? type}
              on={filter.type === type}
              testId={`filter-type:${type}`}
              onToggle={() =>
                setFilter((f) => ({
                  ...f,
                  type: f.type === type ? null : type,
                }))
              }
            />
          ))}
        </div>
      </div>
      {shown.length === 0 && (
        <div className="menu-card flex justify-center px-4 py-6">
          {resultCount}
        </div>
      )}
      <ul className="game-grid">
        {shown.map((game) => {
          const name = gameWords(game.id, game.name);
          const starred = favorites.includes(game.id);
          return (
            <li key={game.id} className="relative flex">
              <button
                type="button"
                data-testid={`game-tile:${game.id}`}
                onClick={() => onSelect(game)}
                className="game-row"
              >
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="pr-9 font-serif-display text-[1.3125rem] leading-tight">
                    {name}
                  </span>
                  <span className="game-meta">
                    {t("{n} players", { n: playersOf(game) })}
                    {typeOf(game) && ` · ${gameWords(game.id, typeOf(game))}`}
                  </span>
                  {game.tagline && (
                    <span className="game-tagline">
                      {gameWords(game.id, game.tagline)}
                    </span>
                  )}
                </span>
              </button>
              <button
                type="button"
                data-testid={`favorite:${game.id}`}
                aria-pressed={starred}
                aria-label={
                  starred
                    ? t("Remove {name} from favorites", { name })
                    : t("Add {name} to favorites", { name })
                }
                onClick={() => toggleFavorite(game.id)}
                className="favorite-star"
                onAnimationEnd={() => setPopped(null)}
                data-popping={popped === game.id && starred ? "" : undefined}
              >
                <StarIcon on={starred} />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

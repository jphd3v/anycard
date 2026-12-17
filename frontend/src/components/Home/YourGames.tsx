import { openGames, type MyGame } from "../../session/myGames";
import { MenuIcons } from "./menuIcons";
import { GamePreview } from "./GamePreview";
import { t } from "../../i18n";
import { PLACES, STATE_LABEL, playedAgo, waitingLabel } from "./gameLabels";

const MAX_SHOWN = 8;

/**
 * The games to pick up, newest first, each a card that opens its table, the
 * ones on this device apart from the online ones. Finished games and online
 * ones out of reach live in "All your games".
 */
export function YourGames({
  games,
  nameOf,
  now,
  onContinue,
  onOpenAll,
}: {
  games: MyGame[];
  nameOf: (rulesId: string) => string;
  now: number;
  onContinue: (game: MyGame) => void;
  onOpenAll: () => void;
}) {
  const open = openGames(games);
  const groups = PLACES.map((place) => ({
    ...place,
    games: open
      .filter((game) => game.where === place.where)
      .slice(0, MAX_SHOWN),
  })).filter((group) => group.games.length > 0);

  return (
    <section
      aria-labelledby="your-games"
      data-testid="home-continue"
      className="flex min-w-0 flex-col gap-1"
    >
      <div className="flex items-center gap-2">
        <h2 id="your-games" className="home-section-title">
          {t("Your games")}
        </h2>
        <button
          type="button"
          data-testid="all-my-games"
          onClick={onOpenAll}
          aria-label={t("All your games ({n})", { n: games.length })}
          className="ml-auto flex min-h-11 items-center gap-1 px-1 text-[0.875rem] font-semibold text-[var(--turn-gold)]"
        >
          {t("All {n}", { n: games.length })} {MenuIcons.next}
        </button>
      </div>
      {groups.length === 0 ? (
        <p className="text-[0.875rem] text-ink-muted">
          {t("No game in progress. Pick one below.")}
        </p>
      ) : (
        groups.map((group) => (
          <div
            key={group.where}
            className="your-games-place"
            data-testid={`your-games:${group.where}`}
          >
            <h3 className="your-games-place-title">{t(group.title)}</h3>
            <ul className="your-games">
              {group.games.map((game) => (
                <li key={game.gameId}>
                  <GameCard
                    game={game}
                    name={nameOf(game.rulesId)}
                    now={now}
                    onContinue={onContinue}
                  />
                </li>
              ))}
            </ul>
          </div>
        ))
      )}
    </section>
  );
}

function GameCard({
  game,
  name,
  now,
  onContinue,
}: {
  game: MyGame;
  name: string;
  now: number;
  onContinue: (game: MyGame) => void;
}) {
  const waiting = game.state === "waiting";
  return (
    <button
      type="button"
      data-testid={`continue:${game.gameId}`}
      onClick={() => onContinue(game)}
      className="menu-card your-game"
    >
      <GamePreview rulesId={game.rulesId} table={game.preview} />
      <span className="flex min-w-0 flex-1 flex-col items-start gap-0.5">
        <span className="font-serif-display text-[1.25rem] leading-tight">
          {name}
        </span>
        <span
          className={`your-game-state${
            game.state === "your-turn" ? " is-yours" : ""
          }`}
          data-testid={`continue-state:${game.gameId}`}
        >
          {waiting ? waitingLabel(game.waitingFor) : t(STATE_LABEL[game.state])}
        </span>
        {!waiting && (
          <span className="text-[0.8125rem] text-ink-muted">
            {playedAgo(game, now)}
          </span>
        )}
      </span>
      {MenuIcons.play}
    </button>
  );
}

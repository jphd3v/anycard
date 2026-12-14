import { openGames, type MyGame } from "../../session/myGames";
import { MenuIcons } from "./menuIcons";
import { GamePreview } from "./GamePreview";
import { t } from "../../i18n";
import { STATE_LABEL, playedAgo, waitingLabel, whereLabel } from "./gameLabels";

const MAX_SHOWN = 8;

/**
 * The games to pick up, newest first, each a card that opens its table.
 * Finished games and online ones out of reach live in "All your games".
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
  const open = openGames(games).slice(0, MAX_SHOWN);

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
      {open.length === 0 ? (
        <p className="text-[0.875rem] text-ink-muted">
          {t("No game in progress. Pick one below.")}
        </p>
      ) : (
        <ul className="your-games">
          {open.map((game) => {
            const waiting = game.state === "waiting";
            return (
              <li key={game.gameId}>
                <button
                  type="button"
                  data-testid={`continue:${game.gameId}`}
                  onClick={() => onContinue(game)}
                  className="menu-card your-game"
                >
                  <GamePreview rulesId={game.rulesId} table={game.preview} />
                  <span className="flex min-w-0 flex-1 flex-col items-start gap-0.5">
                    <span className="font-serif-display text-[1.25rem] leading-tight">
                      {nameOf(game.rulesId)}
                    </span>
                    <span
                      className={`your-game-state${
                        game.state === "your-turn" ? " is-yours" : ""
                      }`}
                      data-testid={`continue-state:${game.gameId}`}
                    >
                      {waiting
                        ? waitingLabel(game.waitingFor)
                        : t(STATE_LABEL[game.state])}
                    </span>
                    <span className="text-[0.8125rem] text-ink-muted">
                      {waiting
                        ? whereLabel(game)
                        : `${whereLabel(game)} · ${playedAgo(game, now)}`}
                    </span>
                  </span>
                  {MenuIcons.play}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

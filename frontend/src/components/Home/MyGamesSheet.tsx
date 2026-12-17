import { useState } from "react";
import {
  canRemove,
  type MyGame,
  type MyGameState,
} from "../../session/myGames";
import { PLACES, STATE_LABEL, playedAgo } from "./gameLabels";
import { MenuIcons } from "./menuIcons";
import { Sheet } from "./Sheet";
import { t } from "../../i18n";

const PILL_CLASS: Record<MyGameState, string> = {
  "your-turn": "bg-success-surface text-success-ink",
  "their-turn": "bg-surface-2 text-ink",
  waiting: "bg-warning-surface text-warning-ink",
  finished: "bg-surface-2 text-ink-muted",
  unavailable: "bg-surface-2 text-ink-muted",
};

const isOver = (game: MyGame) =>
  game.state === "finished" || game.state === "unavailable";

/**
 * Every game this browser keeps, newest first, finished ones too, the ones on
 * this device apart from the online ones. Games on this device can be
 * deleted; online ones out of play only leave this list.
 */
export function MyGamesSheet({
  games,
  nameOf,
  now,
  onOpen,
  onRemove,
  onClose,
}: {
  games: MyGame[];
  nameOf: (rulesId: string) => string;
  now: number;
  onOpen: (game: MyGame) => void;
  onRemove: (games: MyGame[]) => void;
  onClose: () => void;
}) {
  const [asked, setAsked] = useState<MyGame[] | null>(null);

  return (
    <Sheet title={t("Your games")} onClose={onClose} testId="my-games-sheet">
      {PLACES.map(({ where, title }) => {
        const listed = games.filter((game) => game.where === where);
        if (listed.length === 0) return null;
        const over = listed.filter((game) => isOver(game) && canRemove(game));
        const asking = asked?.[0]?.where === where ? asked : null;
        return (
          <section
            key={where}
            aria-labelledby={`my-games-${where}`}
            data-testid={`my-games:${where}`}
            className="flex flex-col gap-2"
          >
            <div className="flex min-h-11 items-center gap-2">
              <h3
                id={`my-games-${where}`}
                className="text-[1rem] font-semibold text-ink"
              >
                {t(title)}
              </h3>
              {over.length > 0 && !asking && (
                <button
                  type="button"
                  data-testid={`clear-finished:${where}`}
                  onClick={() => setAsked(over)}
                  className="ml-auto min-h-11 px-1 text-[0.875rem] font-semibold text-[var(--turn-gold)]"
                >
                  {t("Clear finished ({n})", { n: over.length })}
                </button>
              )}
            </div>
            {asking && (
              <div
                role="alertdialog"
                aria-labelledby={`remove-${where}`}
                data-testid="remove-confirm"
                className="menu-card flex flex-col gap-3 px-4 py-3"
              >
                <p id={`remove-${where}`} className="text-[0.9375rem] text-ink">
                  {removeQuestion(asking)}
                </p>
                <span className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setAsked(null)}
                    className="footer-button px-5"
                  >
                    {t("Cancel")}
                  </button>
                  <button
                    type="button"
                    data-testid="remove-confirm-yes"
                    onClick={() => {
                      setAsked(null);
                      onRemove(asking);
                    }}
                    className="menu-button-gold !min-h-11 px-5"
                  >
                    {where === "device" ? t("Delete") : t("Remove")}
                  </button>
                </span>
              </div>
            )}
            <ul className="menu-group">
              {listed.map((game) => (
                <li key={game.gameId} className="flex items-stretch">
                  <button
                    type="button"
                    data-testid={`my-game:${game.gameId}`}
                    disabled={game.state === "unavailable"}
                    onClick={() => onOpen(game)}
                    className="menu-row min-w-0 flex-1 disabled:cursor-default disabled:hover:bg-transparent"
                  >
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="font-serif-display text-[1.125rem] text-ink">
                        {nameOf(game.rulesId)}
                      </span>
                      <span className="text-[0.875rem] text-ink-muted">
                        {playedAgo(game, now)}
                      </span>
                    </span>
                    <span
                      className={`max-w-[40%] rounded-xl px-2.5 py-1 text-center text-[0.8125rem] font-semibold ${PILL_CLASS[game.state]}`}
                    >
                      {t(STATE_LABEL[game.state])}
                    </span>
                  </button>
                  {canRemove(game) && (
                    <button
                      type="button"
                      data-testid={`remove-game:${game.gameId}`}
                      aria-label={
                        where === "device"
                          ? t("Delete {name}", { name: nameOf(game.rulesId) })
                          : t("Remove {name} from your list", {
                              name: nameOf(game.rulesId),
                            })
                      }
                      onClick={() => setAsked([game])}
                      className="my-game-remove"
                    >
                      {MenuIcons.trash}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </Sheet>
  );
}

function removeQuestion(games: MyGame[]): string {
  const n = games.length;
  if (games[0]?.where === "device") {
    return n === 1
      ? t("Delete this game from the device? This can't be undone.")
      : t("Delete {n} games from the device? This can't be undone.", { n });
  }
  return n === 1
    ? t("Remove this game from your list? Other players keep theirs.")
    : t("Remove {n} games from your list? Other players keep theirs.", { n });
}

import type { MyGame, MyGameState } from "../../session/myGames";
import { STATE_LABEL, playedAgo, whereLabel } from "./gameLabels";
import { Sheet } from "./Sheet";
import { t } from "../../i18n";

const PILL_CLASS: Record<MyGameState, string> = {
  "your-turn": "bg-success-surface text-success-ink",
  "their-turn": "bg-surface-2 text-ink",
  waiting: "bg-warning-surface text-warning-ink",
  finished: "bg-surface-2 text-ink-muted",
  unavailable: "bg-surface-2 text-ink-muted",
};

/** Every game this browser keeps, newest first, finished ones too. */
export function MyGamesSheet({
  games,
  nameOf,
  now,
  onOpen,
  onClose,
}: {
  games: MyGame[];
  nameOf: (rulesId: string) => string;
  now: number;
  onOpen: (game: MyGame) => void;
  onClose: () => void;
}) {
  return (
    <Sheet title={t("Your games")} onClose={onClose} testId="my-games-sheet">
      <ul className="menu-card flex flex-col overflow-hidden">
        {games.map((game) => (
          <li
            key={game.gameId}
            className="border-t border-[var(--menu-line)] first:border-t-0"
          >
            <button
              type="button"
              data-testid={`my-game:${game.gameId}`}
              disabled={game.state === "unavailable"}
              onClick={() => onOpen(game)}
              className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left hover:bg-surface-2/60 disabled:cursor-default disabled:hover:bg-transparent"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="font-serif-display text-[1.0625rem] text-ink">
                  {nameOf(game.rulesId)}
                </span>
                <span className="text-[0.8125rem] text-ink-muted">
                  {whereLabel(game)} · {playedAgo(game, now)}
                </span>
              </span>
              <span
                className={`whitespace-nowrap rounded-full px-2.5 py-1 text-[0.75rem] font-semibold ${PILL_CLASS[game.state]}`}
              >
                {t(STATE_LABEL[game.state])}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

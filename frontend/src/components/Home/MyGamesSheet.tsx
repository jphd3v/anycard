import type { MyGame, MyGameState } from "../../session/myGames";
import { STATE_LABEL, playedAgo, whereLabel } from "./gameLabels";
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
      <ul className="menu-group">
        {games.map((game) => (
          <li key={game.gameId}>
            <button
              type="button"
              data-testid={`my-game:${game.gameId}`}
              disabled={game.state === "unavailable"}
              onClick={() => onOpen(game)}
              className="menu-row disabled:cursor-default disabled:hover:bg-transparent"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="font-serif-display text-[1.125rem] text-ink">
                  {nameOf(game.rulesId)}
                </span>
                <span className="text-[0.875rem] text-ink-muted">
                  {whereLabel(game)} · {playedAgo(game, now)}
                </span>
              </span>
              <span
                className={`max-w-[40%] rounded-xl px-2.5 py-1 text-center text-[0.8125rem] font-semibold ${PILL_CLASS[game.state]}`}
              >
                {t(STATE_LABEL[game.state])}
              </span>
              {game.state !== "unavailable" && MenuIcons.next}
            </button>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

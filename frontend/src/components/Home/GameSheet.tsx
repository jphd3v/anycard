import { useEffect, useState } from "react";
import {
  getGameDefinition,
  type GameDefinition,
} from "../../connection/gameDefinitions";
import type { AvailableGame } from "../../state";
import { GamePreview } from "./GamePreview";
import { Sheet } from "./Sheet";
import { t } from "../../i18n";
import { gameWords } from "../../i18n/gameText";

/** Loads a game's definition once the sheet opens; null until it arrives. */
function useDefinition(rulesId: string): GameDefinition | null {
  const [definition, setDefinition] = useState<GameDefinition | null>(null);
  useEffect(() => {
    let cancelled = false;
    getGameDefinition(rulesId)
      .then((loaded) => {
        if (!cancelled) setDefinition(loaded);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [rulesId]);
  return definition;
}

/**
 * One game, opened from its tile: what it is, and Play. With the family the
 * table then waits for them, or for bots when the player fills the seats;
 * otherwise bots take the other seats at once.
 */
export function GameSheet({
  game,
  withFamily,
  offline,
  isStarting,
  onPlay,
  onHowToPlay,
  onClose,
}: {
  game: AvailableGame;
  /** The table opens for the family to join. */
  withFamily: boolean;
  /** The family's tables cannot be reached, so the game runs here with bots. */
  offline: boolean;
  isStarting: boolean;
  onPlay: (seed?: string) => void;
  onHowToPlay: () => void;
  onClose: () => void;
}) {
  const definition = useDefinition(game.id);
  const [seed, setSeed] = useState("");
  const teams = definition?.teams ?? [];
  const players = game.players ?? definition?.seats.length;

  return (
    <Sheet
      title={gameWords(game.id, game.name)}
      subtitle={[
        players ? t("{n} players", { n: players }) : null,
        teams.length > 0 ? t("in partners") : null,
      ]
        .filter(Boolean)
        .join(" · ")}
      onClose={onClose}
      testId="game-sheet"
    >
      <GamePreview rulesId={game.id} large />
      {game.description && (
        <p className="text-[0.96875rem] leading-relaxed text-ink">
          {gameWords(game.id, game.description)}
        </p>
      )}

      <button
        type="button"
        data-testid="play"
        disabled={isStarting}
        onClick={() => onPlay(seed.trim() || undefined)}
        className="menu-button-gold w-full"
      >
        {isStarting ? t("Starting…") : t("Play")}
      </button>
      {withFamily && (
        <p className="-mt-2 text-center text-[0.8125rem] text-ink-muted">
          {t("Your family can join, or fill the seats with bots at the table.")}
        </p>
      )}
      {offline && (
        <p
          data-testid="play-offline-note"
          className="-mt-2 text-center text-[0.8125rem] text-ink-muted"
        >
          {t("You're offline, so you'll play against bots on this device.")}
        </p>
      )}

      <button
        type="button"
        data-testid="how-to-play"
        onClick={onHowToPlay}
        className="menu-card flex min-h-12 items-center justify-between px-4 text-left text-[0.9375rem] font-semibold text-ink"
      >
        {t("How to play")}
        <span aria-hidden className="text-ink-muted">
          ›
        </span>
      </button>

      <details className="text-[0.8125rem] text-ink-muted">
        <summary className="flex min-h-11 cursor-pointer select-none items-center justify-center">
          {t("Play a particular deal")}
        </summary>
        <div className="mt-1 flex flex-col gap-1.5">
          <label htmlFor="game-seed">
            {t(
              "The same seed deals the same cards. You'll find a game's seed in its menu."
            )}
          </label>
          <input
            id="game-seed"
            value={seed}
            onChange={(event) => setSeed(event.target.value)}
            placeholder={t("Leave blank for a random deal")}
            className="min-h-11 rounded-lg border border-surface-3 bg-surface-2 px-3 font-mono text-ink placeholder:text-ink-muted/60 focus:border-primary focus:outline-none"
          />
        </div>
      </details>
    </Sheet>
  );
}

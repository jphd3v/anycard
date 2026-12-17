import { useEffect, useState } from "react";
import {
  getGameDefinition,
  type GameDefinition,
} from "../../connection/gameDefinitions";
import type { AvailableGame } from "../../state";
import { GamePreview } from "./GamePreview";
import { Disclosure, MenuGroup, MenuRow } from "./menuControls";
import { MenuIcons } from "./menuIcons";
import { Sheet } from "./Sheet";
import { t } from "../../i18n";
import { AnimatedEllipsis } from "../AnimatedEllipsis";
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
      className="game-sheet"
    >
      <GamePreview rulesId={game.id} large />
      <div className="game-options">
        {game.description && (
          <p className="text-[1rem] leading-relaxed text-ink">
            {gameWords(game.id, game.description)}
          </p>
        )}

        <button
          type="button"
          data-testid="play"
          disabled={isStarting}
          onClick={() => onPlay(seed.trim() || undefined)}
          className="menu-button-gold w-full gap-2"
        >
          {MenuIcons.play}
          {isStarting ? <AnimatedEllipsis text={t("Starting…")} /> : t("Play")}
        </button>
        {withFamily && (
          <p className="-mt-1 text-center text-[0.875rem] text-ink-muted">
            {t(
              "Your family can join, or fill the seats with bots at the table."
            )}
          </p>
        )}
        {offline && (
          <p
            data-testid="play-offline-note"
            className="-mt-1 text-center text-[0.875rem] text-ink-muted"
          >
            {t("You're offline, so you'll play against bots on this device.")}
          </p>
        )}

        <MenuGroup>
          <MenuRow
            icon={MenuIcons.book}
            title={t("How to play")}
            testId="how-to-play"
            onClick={onHowToPlay}
          />
          <Disclosure
            icon={MenuIcons.replay}
            label={t("Play a particular deal")}
          >
            <div className="flex flex-col gap-2 p-4 text-[0.875rem] text-ink-muted">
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
                className="menu-input"
              />
            </div>
          </Disclosure>
        </MenuGroup>
      </div>
    </Sheet>
  );
}

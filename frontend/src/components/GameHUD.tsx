import type { GameLayout } from "../../../shared/schemas";
import type { TableWidget } from "../table/widgetAttention";
import { useTableChrome } from "../table/TableChromeContext";
import { useEffect, useState } from "react";
import { useAtomValue } from "jotai";
import {
  availableGamesAtom,
  activeGamesAtom,
  gameSeedAtom,
  rulesIdAtom,
  gameLogVisibleAtom,
  soundEnabledAtom,
  seatStatusAtom,
  playerIdAtom,
} from "../state";
import { useGameLog } from "../session/useGameLog";
import { summarizeGame } from "../session/gameScreen";
import { sfx } from "../utils/audio";
import { GameMenu } from "./GameMenu";
import { GameLogSheet } from "./GameLogSheet";
import { SystemMessage } from "./SystemMessage";
import { t } from "../i18n";
import { gameWords } from "../i18n/gameText";
import { usePresentedView } from "../presenter/presented";

interface GameHUDProps {
  gameId: string;
  layout: GameLayout | null;
  docked: Record<TableWidget, boolean>;
  onRulesClick: () => void;
  onExit: () => void;
  onReset: () => void;
  onResetWithSeed: (seed: string) => void;
  onSettingsClick?: () => void;
  onLetBotPlay: (seatId: string) => void;
  identityLabel: string;
}

type ConfirmType = "restartHand" | "restartSeed" | null;

const generateSeed = (): string => {
  if (typeof crypto !== "undefined" && "getRandomValues" in crypto) {
    const bytes = new Uint8Array(4);
    crypto.getRandomValues(bytes);
    const value =
      (bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3];
    return (value >>> 0).toString(36).toUpperCase().slice(0, 6);
  }
  return Math.random().toString(36).slice(2, 8).toUpperCase();
};

export function GameHUD({
  gameId,
  layout,
  docked,
  onRulesClick,
  onExit,
  onReset,
  onResetWithSeed,
  onSettingsClick,
  onLetBotPlay,
  identityLabel,
}: GameHUDProps) {
  const chrome = useTableChrome();
  const view = usePresentedView();
  const seats = useAtomValue(seatStatusAtom);
  const playerId = useAtomValue(playerIdAtom);
  const otherPeople = seats.some(
    (seat) => seat.playerId !== playerId && seat.occupied && !seat.bot
  );
  const rulesId = useAtomValue(rulesIdAtom);
  const availableGames = useAtomValue(availableGamesAtom);
  const activeGames = useAtomValue(activeGamesAtom);
  const gameSeed = useAtomValue(gameSeedAtom);
  const isLogVisible = useAtomValue(gameLogVisibleAtom);
  const gameLogSession = useGameLog();
  const soundEnabled = useAtomValue(soundEnabledAtom);

  // Sync sound state with audio engine
  useEffect(() => {
    sfx.setEnabled(soundEnabled);
  }, [soundEnabled]);

  const [confirmType, setConfirmType] = useState<ConfirmType>(null);

  const currentGameType = view?.rulesId ?? rulesId ?? "";
  const displayName = gameWords(
    currentGameType,
    availableGames?.find((g) => g.id === currentGameType)?.name ??
      currentGameType ??
      t("Game")
  );

  const gameSummary = summarizeGame({
    gameId,
    view,
    activeGames: activeGames,
    gameSeed,
  });
  const seed = gameSummary.seed || "Unknown";

  useEffect(() => {
    if (!isLogVisible || !gameId) return;
    void gameLogSession.refresh(gameId);
  }, [
    gameId,
    gameLogSession,
    isLogVisible,
    view?.stateVersion,
    view?.lastAction?.id,
  ]);

  const closeMenu = () => chrome.close("menu");
  const cancel = () => setConfirmType(null);
  const withOthers = (alone: string, together: string) =>
    otherPeople ? together : alone;

  return (
    <>
      <GameMenu
        gameId={gameId}
        layout={layout}
        onRules={onRulesClick}
        onScores={() => {
          if (docked.scoreboards) chrome.clickScoreboard(true);
          else chrome.apply([{ kind: "open-scoreboard" }]);
        }}
        onLog={() => void gameLogSession.open(gameId)}
        seed={seed}
        onResetSeed={() => setConfirmType("restartSeed")}
        onRestartHand={() => setConfirmType("restartHand")}
        onExit={onExit}
        onSettings={() => onSettingsClick?.()}
        onLetBotPlay={onLetBotPlay}
        displayName={displayName}
        isBlocked={!!confirmType || isLogVisible}
      />

      {confirmType === "restartSeed" && (
        <SystemMessage
          title={t("Deal a new hand?")}
          text={withOthers(
            t("The current hand ends and new cards are dealt."),
            t(
              "The current hand ends and new cards are dealt. Other people are at the table."
            )
          )}
          primary={{
            label: t("Deal new cards"),
            onClick: () => {
              onResetWithSeed(generateSeed());
              cancel();
              closeMenu();
            },
          }}
          secondary={{ label: t("Cancel"), onClick: cancel }}
          onDismiss={cancel}
        />
      )}

      {confirmType === "restartHand" && (
        <SystemMessage
          title={t("Play this hand again?")}
          text={withOthers(
            t(
              "Everyone goes back to the start of this hand, with the same cards."
            ),
            t(
              "Everyone goes back to the start of this hand, with the same cards. Other people are at the table."
            )
          )}
          primary={{
            label: t("Play it again"),
            onClick: () => {
              onReset();
              cancel();
              closeMenu();
            },
          }}
          secondary={{ label: t("Cancel"), onClick: cancel }}
          onDismiss={cancel}
        />
      )}

      {isLogVisible && (
        <GameLogSheet
          gameId={gameId}
          gameName={displayName}
          seed={seed}
          savedAt={gameSummary.savePersistedAt}
          restoredAt={gameSummary.saveHydratedAt}
          identityLabel={identityLabel}
          layout={layout}
        />
      )}
    </>
  );
}

import { useEffect, useRef } from "react";
import { useSetAtom } from "jotai";
import { isEvaluatingMoveAtom, type StatusMessage } from "../state";
import { serverConnection } from "../connection/connection";
import type { ViewPresenter } from "../presenter/viewPresenter";
import { reactionToGameError } from "../session/gameSession";
import { routeGameEvents } from "../session/gameEvents";
import { useGameLog } from "../session/useGameLog";
import { isPhrase, type Text } from "../../../shared/phrase";
import { t } from "../i18n";

/**
 * What a player reads of a server's error. Messages meant for players come
 * as phrases, translated where they are shown; a plain string is a
 * technical message, kept in the console and told as a plain apology.
 */
function playerMessage(message: Text): Text {
  if (isPhrase(message)) return message;
  console.warn("Server error:", message);
  return t("Something went wrong. Please try again.");
}

/** Session state owned by App that game events read or update. */
export type GameEventSession = {
  showStatus: (message: Omit<StatusMessage, "id">) => void;
};

/**
 * Subscribes to the connection's game events once. State payloads and move rejections
 * go to the view presenter; the game session handles game events itself.
 */
export function useGameEventHandlers(
  presenter: ViewPresenter,
  session: GameEventSession
) {
  const sessionRef = useRef(session);
  useEffect(() => {
    sessionRef.current = session;
  });

  const setIsEvaluating = useSetAtom(isEvaluatingMoveAtom);
  const gameLog = useGameLog();

  useEffect(() => {
    const cleanup = routeGameEvents(serverConnection, {
      onState: (payload) => {
        void presenter.receive(payload);
      },
      onStatus: (message) => {
        if (message.tone === "error") presenter.cancelStartGameRequest();
        sessionRef.current.showStatus(message);
      },
      onGameError: (payload) => {
        presenter.cancelStartGameRequest();
        // The game session says these on a screen of their own.
        const reaction = reactionToGameError(payload.code);
        if (reaction === "leave-missing-game") return;
        if (reaction === "leave-closed-game") return;
        sessionRef.current.showStatus({
          tone: "error",
          message: playerMessage(payload.message),
          source: payload.source ?? "app",
        });
      },
      onEvaluationComplete: () => {
        setIsEvaluating(false);
      },
      onGameEnded: () => gameLog.clear(),
      rollback: () => {
        presenter.rollback();
      },
    });

    return cleanup;
  }, [gameLog, presenter, setIsEvaluating]);
}

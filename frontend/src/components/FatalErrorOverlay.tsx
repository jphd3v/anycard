import { useAtom } from "jotai";
import { fatalErrorAtom } from "../state";
import { SystemMessage } from "./SystemMessage";
import { CopyRow } from "./Home/menuControls";
import { t } from "../i18n";

interface Props {
  gameId: string;
  onExitToSelection: () => void;
  onTakeBack: () => void;
}

/**
 * A table that can't go on: a bot found no move it may play, or nobody has a
 * legal move. Taking back the last move a person made replays the game from
 * before it, so the match goes on another way.
 */
export function FatalErrorOverlay({
  gameId,
  onExitToSelection,
  onTakeBack,
}: Props) {
  const [fatalError, setFatalError] = useAtom(fatalErrorAtom);
  if (!fatalError) return null;
  const close = () => setFatalError(null);

  return (
    <SystemMessage
      testId="fatal-error"
      title={t("The game is stuck")}
      text={t(
        "No move can be played, so the game can't go on. Take back the last move to play on from before it, or go back to Home."
      )}
      primary={{
        label: t("Take back the last move"),
        onClick: () => {
          close();
          onTakeBack();
        },
      }}
      secondary={{
        label: t("Back to Home"),
        onClick: () => {
          close();
          onExitToSelection();
        },
      }}
      onDismiss={close}
      details={
        <>
          <CopyRow label={t("Game ID")} value={gameId} />
          <CopyRow label={t("Error")} value={fatalError.message} multiline />
        </>
      }
    />
  );
}

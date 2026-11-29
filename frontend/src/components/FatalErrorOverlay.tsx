import { useAtom } from "jotai";
import { fatalErrorAtom } from "../state";
import { SystemMessage } from "./SystemMessage";
import { CopyRow } from "./Home/menuControls";
import { t } from "../i18n";

interface Props {
  gameId: string;
  onExitToSelection: () => void;
}

/**
 * A bot that could not play its turn stops the hand. Every other fatal
 * error is a fault in the app, which the error boundary reports instead.
 */
export function FatalErrorOverlay({ gameId, onExitToSelection }: Props) {
  const [fatalError, setFatalError] = useAtom(fatalErrorAtom);
  if (!fatalError) return null;
  const close = () => setFatalError(null);

  return (
    <SystemMessage
      testId="fatal-error"
      title={t("A bot is stuck")}
      text={t(
        "A bot couldn't play its turn, so this hand can't go on. Deal a new hand from the menu, or go back to Home."
      )}
      primary={{
        label: t("Back to Home"),
        onClick: () => {
          close();
          onExitToSelection();
        },
      }}
      secondary={{ label: t("Stay at the table"), onClick: close }}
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

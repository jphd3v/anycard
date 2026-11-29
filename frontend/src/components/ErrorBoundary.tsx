import { Component, type ReactNode } from "react";
import { useAtomValue } from "jotai";
import type { GameLogEntry } from "../../../shared/schemas";
import { gameIdAtom, gameLogAtom, gameSeedAtom, rulesIdAtom } from "../state";
import { requestGameLog } from "../session/gameLog";
import { serverConnection } from "../connection/connection";
import { SystemMessage } from "./SystemMessage";
import { CopyRow } from "./Home/menuControls";
import { gameLogCopyText } from "../session/gameLogText";
import { t } from "../i18n";
import { usePresentedView } from "../presenter/presented";

interface Props {
  children: ReactNode;
  gameId?: string | null;
  rulesId?: string | null;
  gameName?: string | null;
  seed?: string | null;
  gameLog?: GameLogEntry[];
}

interface State {
  hasError: boolean;
  error: Error | null;
  errorInfo: React.ErrorInfo | null;
}

class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null, errorInfo: null };
  }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    this.setState({ errorInfo });
    console.error("ErrorBoundary caught an error:", error, errorInfo);
  }

  errorReport = (): string => {
    const { error, errorInfo } = this.state;
    return [
      `Error: ${error?.name ?? "Error"}: ${error?.message ?? "Unknown error"}`,
      "",
      "Stack:",
      error?.stack ?? "No stack trace",
      "",
      "Component stack:",
      errorInfo?.componentStack ?? "No component stack",
      "",
      `URL: ${window.location.href}`,
      `User agent: ${navigator.userAgent}`,
      `Time: ${new Date().toISOString()}`,
    ].join("\n");
  };

  gameLogReport = async (): Promise<string> => {
    const { gameId, gameName, rulesId, seed } = this.props;
    let entries = this.props.gameLog ?? [];
    if (gameId) {
      try {
        entries = await requestGameLog(serverConnection, gameId);
      } catch (error) {
        console.warn("Failed to fetch the latest game log", error);
      }
    }
    return gameLogCopyText({
      facts: [
        ["Game", gameName ?? rulesId],
        ["Game id", gameId],
        ["Seed", seed],
      ],
      entries,
    });
  };

  handleTryContinue = () => {
    this.setState({ hasError: false, error: null, errorInfo: null });
  };

  handleReturnHome = () => {
    window.history.pushState({}, "", "/");
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      const { error } = this.state;
      return (
        <SystemMessage
          testId="error-boundary"
          title={t("Something went wrong")}
          text={t(
            "Something unexpected happened. You can try to carry on, but the app may not work properly until you go back to Home."
          )}
          primary={{ label: t("Back to Home"), onClick: this.handleReturnHome }}
          secondary={{
            label: t("Try to continue"),
            onClick: this.handleTryContinue,
          }}
          onDismiss={() => {}}
          details={
            <>
              <CopyRow
                label={t("Error")}
                value={
                  error?.stack ??
                  `${error?.name ?? "Error"}: ${error?.message ?? ""}`
                }
                multiline
                copyText={this.errorReport}
              />
              {this.props.gameId && (
                <CopyRow
                  label={t("Game log")}
                  value={this.props.gameId}
                  copyText={this.gameLogReport}
                />
              )}
            </>
          }
        />
      );
    }

    return this.props.children;
  }
}

interface AppErrorBoundaryProps {
  children: ReactNode;
}

export function AppErrorBoundary({ children }: AppErrorBoundaryProps) {
  const gameId = useAtomValue(gameIdAtom);
  const rulesId = useAtomValue(rulesIdAtom);
  const view = usePresentedView();
  const gameSeed = useAtomValue(gameSeedAtom);
  const gameLog = useAtomValue(gameLogAtom);

  const metadataSeed =
    view?.metadata && typeof view.metadata.seed === "string"
      ? view.metadata.seed
      : null;
  const effectiveSeed = metadataSeed ?? gameSeed ?? null;

  return (
    <ErrorBoundary
      gameId={gameId}
      rulesId={rulesId}
      gameName={view?.gameName ?? rulesId ?? null}
      seed={effectiveSeed}
      gameLog={gameLog}
    >
      {children}
    </ErrorBoundary>
  );
}

import type { BackendRuntimeInfo } from "../state";
import { t } from "../i18n";

/**
 * The server's commit for About, when it was built from another commit than
 * the app: a phone updates from the store at its own pace while the server is
 * redeployed. Null on the web (one deploy serves both), offline, or when the
 * server doesn't say.
 */
export function serverVersionLine(
  appCommit: string,
  server: BackendRuntimeInfo | null
): string | null {
  if (!server || server.commitHash === "dev") return null;
  if (server.commitHash === appCommit) return null;
  if (server.commitUnixTs === null)
    return t("Server {commit}", { commit: server.commitHash });
  const when = new Date(server.commitUnixTs * 1000)
    .toISOString()
    .slice(0, 16)
    .replace("T", " ");
  return t("Server {commit} · {when} UTC", { commit: server.commitHash, when });
}

/** What the version button copies: the app line, then the server's if any. */
export function copiedVersionText(
  appLine: string,
  serverLine: string | null
): string {
  return serverLine ? `${appLine}\n${serverLine}` : appLine;
}

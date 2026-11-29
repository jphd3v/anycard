import type { ServerConnectionState } from "../../state";
import { CloudIcon, CloudOffIcon } from "../CloudIcons";
import { t } from "../../i18n";

/** Beside the avatar on Home, only while the app is not online. */
export function ServerStatus({
  connection,
}: {
  connection: ServerConnectionState | null;
}) {
  if (connection === null || connection === "online") return null;
  const offline = connection === "offline";
  return (
    <span
      role="status"
      data-testid="server-status"
      data-state={connection}
      className={`server-status ${offline ? "server-status-offline" : ""}`}
    >
      {offline ? <CloudOffIcon /> : <CloudIcon />}
      <span className={offline ? "" : "sr-only"}>
        {offline ? t("Offline") : t("Connecting")}
      </span>
    </span>
  );
}

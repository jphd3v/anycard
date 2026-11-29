import { useEffect, useState } from "react";
import type { ServerConnectionState } from "../state";

/** A quick connect or a short drop shows nothing. */
const SHOW_AFTER_MS = 1500;

/**
 * The connection to show: "online" until another state has lasted a moment,
 * so the indicator does not flash while the app connects or reconnects.
 */
export function useShownConnection(
  connection: ServerConnectionState | null
): ServerConnectionState | null {
  const [shown, setShown] = useState<ServerConnectionState | null>(
    connection === null ? null : "online"
  );
  useEffect(() => {
    if (connection === null || connection === "online") {
      setShown(connection);
      return;
    }
    const timer = window.setTimeout(() => setShown(connection), SHOW_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [connection]);
  return shown;
}

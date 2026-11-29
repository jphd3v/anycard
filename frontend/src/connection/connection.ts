import { createLocalConnection } from "./localConnection";
import { createRoutedConnection } from "./routedConnection";
import type { ServerConnection } from "./serverConnection";
import { HAS_NATIVE_SERVER_URL, IS_NATIVE_APP, SERVER_URL } from "./serverUrl";
import { createSocketConnection } from "./socketConnection";

const OFFLINE_SESSION_KEY = "anycard:offline";

/**
 * Play on this device instead of on the server: chosen once when the page
 * opens. An Android app without a server URL always plays here; on the web,
 * `?offline=1` turns it on for the rest of the browser tab's session and
 * `?offline=0` turns it off again.
 */
function choosesOffline(): boolean {
  if (IS_NATIVE_APP && !HAS_NATIVE_SERVER_URL) return true;
  if (typeof window === "undefined") return false;
  const requested = new URLSearchParams(window.location.search).get("offline");
  try {
    if (requested === "1")
      window.sessionStorage.setItem(OFFLINE_SESSION_KEY, "1");
    if (requested === "0")
      window.sessionStorage.removeItem(OFFLINE_SESSION_KEY);
    return window.sessionStorage.getItem(OFFLINE_SESSION_KEY) === "1";
  } catch {
    return requested === "1";
  }
}

export const IS_OFFLINE = choosesOffline();

// Games are kept on the device; ask the browser not to evict them.
if (IS_OFFLINE && typeof navigator !== "undefined") {
  void navigator.storage?.persist?.().catch(() => false);
}

const deviceEngine = () =>
  createLocalConnection(
    () =>
      new Worker(new URL("../worker/engine.worker.ts", import.meta.url), {
        type: "module",
      })
  );

/**
 * The one connection the app uses: the engine worker offline; with a server,
 * the socket, and the worker for the list of games and for games on the
 * device by someone who is not in the family.
 */
export const serverConnection: ServerConnection = IS_OFFLINE
  ? deviceEngine()
  : createRoutedConnection(createSocketConnection(SERVER_URL), deviceEngine());

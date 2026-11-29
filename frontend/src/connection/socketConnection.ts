import { io, Socket } from "socket.io-client";
import {
  getGuestId,
  initSupabaseTokenRefresh,
  isSupabaseIdentityEnabledOnClient,
  resolveSupabaseAccessToken,
} from "../auth/supabase-identity";
import { reportedServerIdentityEnabled } from "./restClient";
import {
  REQUEST_DESCRIPTIONS,
  SERVER_EVENT_NAMES,
  parseAck,
  parseServerEvent,
  type ServerConnection,
  type ServerEvent,
} from "./serverConnection";

const SOCKET_ACK_TIMEOUT_MS = 10000;

/** The socket.io adapter. The socket opens on first use and sends the browser's identity. */
export function createSocketConnection(serverUrl: string): ServerConnection {
  let socket: Socket | null = null;
  let lastAuthRefreshToken: string | null = null;
  const listeners = new Set<(event: ServerEvent) => void>();

  const ensureSocket = (): Socket => {
    if (socket) return socket;
    const s = io(serverUrl, {
      transports: ["websocket"],
      auth: (cb) => {
        const guestId = getGuestId();
        if (!isSupabaseIdentityEnabledOnClient()) {
          cb({ guestId });
          return;
        }
        if (reportedServerIdentityEnabled() === false) {
          cb({ guestId });
          return;
        }

        void resolveSupabaseAccessToken()
          .then((token) => {
            cb(token ? { token, guestId } : { guestId });
          })
          .catch((error) => {
            console.warn("[Identity] Failed to resolve auth token", error);
            cb({ guestId });
          });
      },
    });
    socket = s;

    // A server that cannot be reached counts as gone, whether the attempt
    // fails or is cut off; socket.io keeps trying to connect on its own.
    const unreachable = () => {
      const event = parseServerEvent("disconnect", undefined);
      if (event) for (const listener of [...listeners]) listener(event);
    };
    s.on("connect_error", unreachable);
    s.io.on("reconnect_attempt", unreachable);

    for (const name of SERVER_EVENT_NAMES) {
      s.on(name, (raw: unknown) => {
        const event = parseServerEvent(name, raw);
        if (!event) {
          console.warn("[socket] Ignoring malformed payload", name, raw);
          return;
        }
        for (const listener of [...listeners]) listener(event);
      });
    }

    const sendIdentity = () => {
      if (reportedServerIdentityEnabled() === false) return;
      s.emit("auth:refresh", {
        token: lastAuthRefreshToken,
        guestId: getGuestId(),
      });
    };
    // A sign-in while the socket is still connecting may miss its handshake,
    // which was sent as a guest: it goes once the socket is up.
    let identityChangedOffline = false;
    s.on("connect", () => {
      if (!identityChangedOffline) return;
      identityChangedOffline = false;
      sendIdentity();
    });
    initSupabaseTokenRefresh((token) => {
      if (lastAuthRefreshToken === token) return;
      lastAuthRefreshToken = token;
      if (!s.connected) {
        identityChangedOffline = true;
        return;
      }
      sendIdentity();
    });
    return s;
  };

  return {
    connect() {
      const s = ensureSocket();
      if (!s.connected) s.connect();
    },
    send(name, ...args) {
      ensureSocket().emit(name, ...args);
    },
    request(name, payload) {
      const s = ensureSocket();
      return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          reject(new Error(`Timed out while ${REQUEST_DESCRIPTIONS[name]}`));
        }, SOCKET_ACK_TIMEOUT_MS);

        s.emit(name, payload, (rawAck: unknown) => {
          clearTimeout(timeout);
          try {
            resolve(parseAck(name, rawAck));
          } catch (err) {
            reject(err);
          }
        });
      });
    },
    subscribe(listener) {
      ensureSocket();
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

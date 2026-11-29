import { isOnDevice } from "./gamePlace";
import type {
  ServerCommands,
  ServerConnection,
  ServerEvent,
  ServerRequests,
} from "./serverConnection";

/**
 * One connection with two engines behind it: the server, for sign-in, the
 * family and online games, and the engine on this device, for the list of
 * games and games against bots by someone who is not in the family. A game goes to the device when
 * it is started with `onDevice`; after that its id (`local-…`) routes every
 * command for it. While a game on the device is open, the server coming and
 * going does not reach the app, so the table never waits for it.
 */
export function createRoutedConnection(
  online: ServerConnection,
  device: ServerConnection
): ServerConnection {
  const listeners = new Set<(event: ServerEvent) => void>();
  let onDeviceNow = false;
  let onlineUp: boolean | null = null;
  let reportedUp: boolean | null = null;

  const deliver = (event: ServerEvent) => {
    for (const listener of [...listeners]) listener(event);
  };
  const reportOnline = () => {
    if (onlineUp === null || onlineUp === reportedUp) return;
    reportedUp = onlineUp;
    deliver({ name: onlineUp ? "connect" : "disconnect", payload: undefined });
  };
  const enter = (deviceGame: boolean) => {
    onDeviceNow = deviceGame;
    if (!deviceGame) reportOnline();
  };

  online.subscribe((event) => {
    if (event.name === "connect" || event.name === "disconnect") {
      onlineUp = event.name === "connect";
      if (!onDeviceNow) reportOnline();
      return;
    }
    deliver(event);
  });
  device.subscribe((event) => {
    // The device is always there; only the server's state is news.
    if (event.name === "connect" || event.name === "disconnect") return;
    deliver(event);
  });

  const gameIdOf = (
    name: keyof ServerCommands,
    args: unknown[]
  ): string | null => {
    const [first] = args;
    if (name === "game:reset" && typeof first === "string") return first;
    if (first && typeof first === "object" && "gameId" in first) {
      const { gameId } = first as { gameId: unknown };
      return typeof gameId === "string" ? gameId : null;
    }
    return null;
  };

  return {
    connect() {
      online.connect();
    },
    send(name, ...args) {
      if (name === "game:start") {
        const [rulesId, seed, options] = args as ServerCommands["game:start"];
        const { onDevice, ...rest } = options ?? {};
        enter(onDevice === true);
        (onDevice ? device : online).send("game:start", rulesId, seed, rest);
        return;
      }
      if (name === "game:leave") {
        (onDeviceNow ? device : online).send("game:leave");
        enter(false);
        return;
      }
      const gameId = gameIdOf(name, args);
      const toDevice = gameId !== null && isOnDevice(gameId);
      if (name === "game:join" || name === "game:watch") enter(toDevice);
      (toDevice ? device : online).send(name, ...args);
    },
    request(name, payload) {
      // The games come with the app, so the menus never wait for the
      // server; a game only a newer server knows is asked from it.
      if (name === "games:list") return device.request(name, payload);
      if (name === "game:definition") {
        const definition =
          payload as ServerRequests["game:definition"]["payload"];
        return device
          .request("game:definition", definition)
          .then((ack) =>
            ack.ok ? ack : online.request("game:definition", definition)
          ) as ReturnType<typeof online.request<typeof name>>;
      }
      const gameId =
        payload && typeof payload === "object" && "gameId" in payload
          ? (payload as { gameId: unknown }).gameId
          : null;
      const target =
        typeof gameId === "string" && isOnDevice(gameId) ? device : online;
      return target.request(name, payload);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

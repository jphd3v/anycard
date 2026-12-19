import {
  parseAck,
  parseServerEvent,
  type ServerCommands,
  type ServerConnection,
  type ServerEvent,
  type ServerRequests,
} from "./serverConnection";

export type SentCommand = {
  [K in keyof ServerCommands]: { name: K; args: ServerCommands[K] };
}[keyof ServerCommands];

export type MemoryConnection = ServerConnection & {
  /** Commands sent so far, oldest first. */
  readonly sent: SentCommand[];
  /**
   * Delivers a raw server event through the same validation as every other
   * connection. Returns false when the payload is rejected at the seam.
   */
  deliver(name: string, raw?: unknown): boolean;
};

/**
 * In-memory adapter for tests: records what the client sends and lets the
 * test play the server. `respond` answers `request` with a raw ack.
 */
export function createMemoryConnection(
  respond: (name: keyof ServerRequests, payload: unknown) => unknown = () =>
    undefined
): MemoryConnection {
  const listeners = new Set<(event: ServerEvent) => void>();
  const sent: SentCommand[] = [];
  let connected = false;

  const deliver = (name: string, raw?: unknown): boolean => {
    const event = parseServerEvent(name, raw);
    if (!event) return false;
    for (const listener of [...listeners]) listener(event);
    return true;
  };

  return {
    sent,
    deliver,
    connect() {
      if (connected) return;
      connected = true;
      deliver("connect");
    },
    send(name, ...args) {
      sent.push({ name, args } as SentCommand);
    },
    async request(name, payload) {
      return parseAck(name, respond(name, payload));
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

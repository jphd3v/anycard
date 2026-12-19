import type { FromWorker, WorkerPort } from "./localProtocol";
import {
  REQUEST_DESCRIPTIONS,
  parseAck,
  parseServerEvent,
  type ServerConnection,
  type ServerEvent,
} from "./serverConnection";

const REQUEST_TIMEOUT_MS = 10000;

/**
 * The adapter for play on this device: the engine runs in a worker that
 * answers the table's message set. Payloads are checked at the seam exactly as
 * every other connection checks them.
 */
export function createLocalConnection(
  openWorker: () => WorkerPort
): ServerConnection {
  let worker: WorkerPort | null = null;
  let nextRequestId = 1;
  const pending = new Map<number, (raw: unknown) => void>();
  const listeners = new Set<(event: ServerEvent) => void>();

  const deliver = (event: ServerEvent) => {
    for (const listener of [...listeners]) listener(event);
  };

  const ensureWorker = (): WorkerPort => {
    if (worker) return worker;
    const opened = openWorker();
    opened.addEventListener("message", ({ data }: { data: FromWorker }) => {
      if (data.kind === "ack") {
        pending.get(data.id)?.(data.payload);
        pending.delete(data.id);
        return;
      }
      const event = parseServerEvent(data.name, data.payload);
      if (!event) {
        console.warn("[local] Ignoring malformed payload", data.name);
        return;
      }
      deliver(event);
    });
    worker = opened;
    // The worker is ready as soon as it exists; announce it like a socket.
    queueMicrotask(() => deliver({ name: "connect", payload: undefined }));
    return opened;
  };

  return {
    connect() {
      ensureWorker();
    },
    send(name, ...args) {
      ensureWorker().postMessage({ kind: "send", name, args });
    },
    request(name, payload) {
      const port = ensureWorker();
      const id = nextRequestId++;
      return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`Timed out while ${REQUEST_DESCRIPTIONS[name]}`));
        }, REQUEST_TIMEOUT_MS);
        pending.set(id, (raw) => {
          clearTimeout(timeout);
          try {
            resolve(parseAck(name, raw));
          } catch (err) {
            reject(err);
          }
        });
        port.postMessage({ kind: "request", id, name, payload });
      });
    },
    subscribe(listener) {
      ensureWorker();
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

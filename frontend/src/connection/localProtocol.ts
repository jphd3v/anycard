/** Messages between the page and the engine worker (`worker/engine.worker.ts`). */

/** Page to worker: a command, or a request the worker acknowledges. */
export type ToWorker =
  | { kind: "send"; name: string; args: unknown[] }
  | { kind: "request"; id: number; name: string; payload: unknown };

/** Worker to page: a server event, or the ack of one request. */
export type FromWorker =
  | { kind: "event"; name: string; payload?: unknown }
  | { kind: "ack"; id: number; payload: unknown };

/** The part of a Worker the local connection uses, so tests can fake it. */
export type WorkerPort = {
  postMessage(message: ToWorker): void;
  addEventListener(
    type: "message",
    listener: (event: { data: FromWorker }) => void
  ): void;
};

import { test } from "node:test";
import assert from "node:assert/strict";
import { createLocalConnection } from "../frontend/src/connection/localConnection.js";
import type {
  FromWorker,
  ToWorker,
  WorkerPort,
} from "../frontend/src/connection/localProtocol.js";
import type { ServerEvent } from "../frontend/src/connection/serverConnection.js";

function fakeWorker(answer: (message: ToWorker) => FromWorker[] = () => []) {
  const sent: ToWorker[] = [];
  let listener: ((event: { data: FromWorker }) => void) | null = null;
  const port: WorkerPort = {
    postMessage(message) {
      sent.push(message);
      for (const reply of answer(message)) listener?.({ data: reply });
    },
    addEventListener(_type, next) {
      listener = next;
    },
  };
  return {
    port,
    sent,
    emit: (data: FromWorker) => listener?.({ data }),
  };
}

test("commands reach the worker and events pass the client's validation", async () => {
  const worker = fakeWorker();
  const connection = createLocalConnection(() => worker.port);
  const events: ServerEvent[] = [];
  connection.subscribe((event) => events.push(event));
  await Promise.resolve();

  connection.send("game:start", "briscola", "SEED");
  assert.deepEqual(worker.sent, [
    { kind: "send", name: "game:start", args: ["briscola", "SEED"] },
  ]);

  worker.emit({ kind: "event", name: "game:status", payload: { nope: 1 } });
  worker.emit({
    kind: "event",
    name: "game:status",
    payload: { message: "hi", tone: "info", source: "app" },
  });
  assert.deepEqual(
    events.map((event) => event.name),
    ["connect", "game:status"],
    "the worker announces itself and malformed events are dropped"
  );
});

test("requests resolve with checked acks and reject malformed ones", async () => {
  const worker = fakeWorker((message) =>
    message.kind === "request"
      ? [
          {
            kind: "ack",
            id: message.id,
            payload:
              message.name === "games:list"
                ? { games: [{ id: "g", name: "G", description: "" }] }
                : { ok: true, entries: "nope" },
          },
        ]
      : []
  );
  const connection = createLocalConnection(() => worker.port);

  const list = await connection.request("games:list", {});
  assert.deepEqual(
    list.games.map((game) => game.id),
    ["g"]
  );
  await assert.rejects(connection.request("game:get-log", { gameId: "g1" }), {
    message: "Invalid response while fetching game log",
  });
});

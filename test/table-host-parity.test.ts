import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import {
  io as connect,
  type Socket as ClientSocket,
} from "../frontend/node_modules/socket.io-client/build/esm/index.js";
import "../backend/src/game-data-fs.js";

process.env.SUPABASE_IDENTITY_ENABLED = "false";
process.env.SUPABASE_AUTOSAVE_ENABLED = "false";

const { Server } =
  await import("../backend/node_modules/socket.io/dist/index.js");
const { initSocket } = await import("../backend/src/socket.js");
const { createLocalTable } =
  await import("../frontend/src/worker/localTable.js");

/**
 * The server and the device run one Table host behind two transports, so the
 * same commands get the same answers from both: which messages come back,
 * and the same refusals in the same words. Payloads that name the game (its
 * id, its views) are left out; server-worker-parity.test.ts compares views.
 */

type Answer = { name: string; message?: unknown; code?: unknown };
type Step = (gameId: string) => [string, ...unknown[]];

const SCRIPT: Step[] = [
  () => ["game:start", "crazy-eights", "HOST-PARITY", { seatId: "P1" }],
  (gameId) => ["game:join", { gameId, playerId: "P9" }],
  (gameId) => ["game:set-seat-ai", { gameId, seatId: "P1", bot: true }],
  (gameId) => ["game:set-seat-ai", { gameId, seatId: "P9", bot: true }],
  () => ["game:intent", { type: "nope" }],
  () => ["game:reset", { not: "an id" }],
  () => ["game:watch", { gameId: "no-such-game" }],
  () => ["game:join", null],
  () => ["game:start", 42],
  (gameId) => ["game:take-back", { gameId }],
  (gameId) => ["game:fill-with-bots", { gameId }],
  () => ["game:start", "briscola", "HOST-PARITY", { bots: true }],
];

/** What one step answered: each kind of message once, refusals in full. */
function summarize(events: { name: string; payload: unknown }[]): Answer[] {
  const seen = new Map<string, Answer>();
  for (const { name, payload } of events) {
    const { message, code } = (payload ?? {}) as Answer;
    const answer: Answer =
      name === "game:error" || name === "game:status"
        ? { name, message, ...(code ? { code } : {}) }
        : { name };
    seen.set(JSON.stringify(answer), answer);
  }
  return [...seen.values()].sort((a, b) =>
    JSON.stringify(a).localeCompare(JSON.stringify(b))
  );
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Waits for a step's answer: every step is answered, so until the first
 * message comes and then nothing more for a moment, however slow the host.
 */
async function answered(events: unknown[]): Promise<void> {
  const deadline = Date.now() + 5000;
  while (events.length === 0 && Date.now() < deadline) await pause(10);
  let seen = -1;
  while (seen !== events.length && Date.now() < deadline) {
    seen = events.length;
    await pause(200);
  }
}

/** Runs the script, collecting the answer to each step. */
async function run(
  send: (name: string, args: unknown[]) => void,
  events: { name: string; payload: unknown }[]
): Promise<Answer[][]> {
  const answers: Answer[][] = [];
  let gameId = "";
  for (const step of SCRIPT) {
    events.length = 0;
    const [name, ...args] = step(gameId);
    send(name, args);
    await answered(events);
    const started = events.find((e) => e.name === "game:start:success");
    if (started && !gameId) {
      gameId = (started.payload as { gameId: string }).gameId;
    }
    answers.push(summarize(events));
  }
  return answers;
}

const httpServer = http.createServer();
const server = new Server(httpServer, { transports: ["websocket"] });
let socket: ClientSocket;

before(async () => {
  initSocket(server);
  await new Promise<void>((resolve) =>
    httpServer.listen(0, "127.0.0.1", resolve)
  );
  const { port } = httpServer.address() as AddressInfo;
  socket = connect(`http://127.0.0.1:${port}`, {
    transports: ["websocket"],
    forceNew: true,
    auth: { guestId: "guest-table-host-parity" },
  });
  await new Promise<void>((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("connect_error", reject);
  });
});

after(async () => {
  socket.disconnect();
  await server.close();
});

test("the server and the device answer the same commands the same way", async () => {
  const onServerEvents: { name: string; payload: unknown }[] = [];
  socket.onAny((name: string, payload: unknown) => {
    // The family's own messages are the server's, not the table's.
    if (!name.startsWith("family:")) onServerEvents.push({ name, payload });
  });
  const onServer = await run(
    (name, args) => socket.emit(name, ...args),
    onServerEvents
  );

  const onDeviceEvents: { name: string; payload: unknown }[] = [];
  const table = createLocalTable((name, payload) =>
    onDeviceEvents.push({ name, payload })
  );
  const onDevice = await run(
    (name, args) => table.command(name, args),
    onDeviceEvents
  );

  assert.deepEqual(onDevice, onServer);
  // The script is meaningful: it started a game and was refused on the way.
  assert.ok(onServer[0].some((a) => a.name === "game:start:success"));
  assert.ok(onServer.flat().filter((a) => a.name === "game:error").length >= 6);
});

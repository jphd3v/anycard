import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
// Each library is a dependency of its own package.
import {
  io as connect,
  type Socket as ClientSocket,
} from "../frontend/node_modules/socket.io-client/build/esm/index.js";
import "../backend/src/game-data-fs.js";

// Configuration is read on import: identity and autosave off.
process.env.SUPABASE_IDENTITY_ENABLED = "false";
process.env.SUPABASE_AUTOSAVE_ENABLED = "false";

const { Server } =
  await import("../backend/node_modules/socket.io/dist/index.js");
const { initSocket } = await import("../backend/src/socket.js");

const httpServer = http.createServer();
const server = new Server(httpServer, {
  transports: ["websocket"],
  maxHttpBufferSize: 64 * 1024,
});
let url = "";
const clients: ClientSocket[] = [];

before(async () => {
  initSocket(server);
  await new Promise<void>((resolve) =>
    httpServer.listen(0, "127.0.0.1", resolve)
  );
  url = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
});

after(async () => {
  for (const client of clients) client.disconnect();
  await server.close();
});

async function client(): Promise<ClientSocket> {
  // A guest id stands in for a person: seats are held by someone.
  const socket = connect(url, {
    transports: ["websocket"],
    forceNew: true,
    auth: { guestId: `guest-${clients.length}-socket-security` },
  });
  clients.push(socket);
  await new Promise<void>((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("connect_error", reject);
  });
  return socket;
}

function next<T = unknown>(socket: ClientSocket, event: string): Promise<T> {
  return new Promise((resolve) => socket.once(event, resolve));
}

async function startGame(socket: ClientSocket): Promise<string> {
  const started = next<{ gameId: string }>(socket, "game:start:success");
  socket.emit("game:start", "crazy-eights", "SOCKET-SEC", { seatId: "P1" });
  return (await started).gameId;
}

test("malformed payloads are refused without taking the server down", async () => {
  const socket = await client();
  const errors: unknown[] = [];
  socket.on("game:error", (error) => errors.push(error));

  socket.emit("game:retry-ai-turn");
  socket.emit("game:reset-seed");
  socket.emit("game:reset", { not: "an id" });
  socket.emit("game:set-seat-ai", "seat");
  socket.emit("game:start", 42);
  socket.emit("game:start", "x".repeat(500));
  socket.emit("game:join", null);
  socket.emit("game:watch");
  socket.emit("game:intent", { type: "nope" });
  socket.emit("auth:refresh", 7);
  socket.emit("game:get-log", { gameId: "g" }, "not a callback");

  const games = await socket.emitWithAck("games:list", {});
  assert.ok(Array.isArray((games as { games: unknown[] }).games));
  assert.ok(errors.length >= 8, `errors: ${errors.length}`);
});

test("only someone seated at the table hands a seat to a bot", async () => {
  const seated = await client();
  const gameId = await startGame(seated);
  const watcher = await client();
  const seats = next(watcher, "game:seats");
  watcher.emit("game:watch", { gameId });
  await seats;

  const refusal = next<{ code?: string }>(watcher, "game:error");
  watcher.emit("game:set-seat-ai", { gameId, seatId: "P2", bot: true });
  assert.equal((await refusal).code, "not-joined");

  const changed = next<{ seats: { playerId: string; bot?: boolean }[] }>(
    seated,
    "game:seats"
  );
  seated.emit("game:set-seat-ai", { gameId, seatId: "P2", bot: true });
  const p2 = (await changed).seats.find((seat) => seat.playerId === "P2");
  assert.equal(p2?.bot, true);
});

test("a connection may start only a few games a minute", async () => {
  const socket = await client();
  for (let i = 0; i < 5; i += 1) await startGame(socket);
  const refusal = next<{ message: { key: string } }>(socket, "game:error");
  socket.emit("game:start", "crazy-eights");
  assert.match((await refusal).message.key, /Too many new games/);
});

test("a flood of events from one connection is cut off", async () => {
  const socket = await client();
  const refusal = next<{ message: { key: string } }>(socket, "game:error");
  for (let i = 0; i < 70; i += 1) socket.emit("games:list", {}, () => {});
  assert.match((await refusal).message.key, /Too many requests/);
});

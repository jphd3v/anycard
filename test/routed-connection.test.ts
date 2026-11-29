import { test } from "node:test";
import assert from "node:assert/strict";
import { createMemoryConnection } from "../frontend/src/connection/memoryConnection.js";
import { createRoutedConnection } from "../frontend/src/connection/routedConnection.js";
import type { ServerEvent } from "../frontend/src/connection/serverConnection.js";

/**
 * One connection for the app with two engines behind it: the server for the
 * family and online games, the device for games against bots by someone
 * who is not in the family.
 */
function setup() {
  const online = createMemoryConnection();
  const device = createMemoryConnection();
  const routed = createRoutedConnection(online, device);
  const events: ServerEvent["name"][] = [];
  routed.subscribe((event) => events.push(event.name));
  return { online, device, routed, events };
}

const names = (connection: ReturnType<typeof createMemoryConnection>) =>
  connection.sent.map((command) => command.name);

test("a game started on the device, and every command for it, go to the device", () => {
  const { online, device, routed } = setup();

  routed.send("game:start", "briscola", "SEED", { onDevice: true });
  routed.send("game:join", { gameId: "local-abc", playerId: "P1" });
  routed.send("game:intent", {
    type: "action",
    gameId: "local-abc",
    playerId: "P1",
    action: "start-game",
  });

  assert.deepEqual(names(device), ["game:start", "game:join", "game:intent"]);
  assert.deepEqual(device.sent[0]?.args, ["briscola", "SEED", {}]);
  assert.deepEqual(names(online), []);
});

test("online games and the family stay on the server", () => {
  const { online, device, routed } = setup();

  routed.send("game:start", "briscola", undefined, { seatId: "P1" });
  routed.send("game:join", { gameId: "g1", playerId: "P2" });
  routed.send("game:fill-with-bots", { gameId: "g1" });

  assert.deepEqual(names(online), [
    "game:start",
    "game:join",
    "game:fill-with-bots",
  ]);
  assert.deepEqual(names(device), []);
});

test("events from both reach the app; the device's own connect does not", () => {
  const { online, device, events } = setup();

  online.deliver("connect");
  device.deliver("connect");
  device.deliver("game:start:success", { gameId: "local-1", rulesId: "x" });
  online.deliver("family:status", { required: true, member: false });

  assert.deepEqual(events, ["connect", "game:start:success", "family:status"]);
});

test("while a game on the device is open, losing the server does not stop it; leaving it reports the server as it is", () => {
  const { online, routed, events } = setup();
  online.deliver("connect");
  routed.send("game:join", { gameId: "local-abc", playerId: "P1" });

  online.deliver("disconnect");
  assert.deepEqual(events, ["connect"]);

  routed.send("game:leave");
  assert.deepEqual(events, ["connect", "disconnect"]);
});

test("the game list comes from the device, so Home never waits for the server", async () => {
  const asked: string[] = [];
  const answer = (where: string) => (name: string) => {
    asked.push(`${where}:${name}`);
    return { games: [] };
  };
  const routed = createRoutedConnection(
    createMemoryConnection(answer("online")),
    createMemoryConnection(answer("device"))
  );

  await routed.request("games:list", {});
  assert.deepEqual(asked, ["device:games:list"]);
});

test("a game's definition comes from the device; one it does not have is asked from the server", async () => {
  const asked: string[] = [];
  const answer = (where: string) => (name: string) => {
    asked.push(`${where}:${name}`);
    return { ok: false, message: "Unknown game" };
  };
  const routed = createRoutedConnection(
    createMemoryConnection(answer("online")),
    createMemoryConnection(answer("device"))
  );

  await routed.request("game:definition", { rulesId: "newer-game" });
  assert.deepEqual(asked, ["device:game:definition", "online:game:definition"]);
});

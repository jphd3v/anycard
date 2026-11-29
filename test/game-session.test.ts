import { test } from "node:test";
import assert from "node:assert/strict";
import type { GameView } from "../shared/schemas.js";
import { createMemoryConnection } from "../frontend/src/connection/memoryConnection.js";
import {
  createGameSession,
  type RecentGameEntry,
  type GameSessionHistory,
  type GameSessionState,
} from "../frontend/src/session/gameSession.js";

const flushMicrotasks = () =>
  new Promise<void>((resolve) => setImmediate(resolve));

class FakeHistory implements GameSessionHistory {
  entries: string[];
  private listeners = new Set<() => void>();

  constructor(path: string) {
    this.entries = [path];
  }
  path() {
    return this.entries[this.entries.length - 1] ?? "/";
  }
  push(path: string) {
    this.entries.push(path);
  }
  replace(path: string) {
    this.entries[this.entries.length - 1] = path;
  }
  listen(onNavigate: () => void) {
    this.listeners.add(onNavigate);
    return () => this.listeners.delete(onNavigate);
  }
  /** The user moves to `path` with the back or forward button. */
  pop(path: string) {
    this.entries.push(path);
    for (const listener of [...this.listeners]) listener();
  }
}

const recentPlayer = (gameId: string, playerId: string): RecentGameEntry => ({
  gameId,
  rulesId: "durak",
  lastPlayerId: playerId,
  lastJoinedAt: 1,
});

function setup(options: {
  path: string;
  recent?: RecentGameEntry[];
  gameExists?: boolean;
  activeGames?: { gameId: string; rulesId: string }[];
}) {
  const connection = createMemoryConnection();
  const history = new FakeHistory(options.path);
  let recent = options.recent ?? [];
  let view: GameView | null = null;
  let lobbyRefreshes = 0;
  let state: GameSessionState | null = null;

  const session = createGameSession({
    connection,
    history,
    lobby: {
      availableRulesIds: () => ["durak", "bridge"],
      activeGames: () => options.activeGames ?? [],
      refreshActiveGames: async () => {
        lobbyRefreshes++;
      },
      gameExists: async () => options.gameExists ?? true,
    },
    recentGames: {
      get: () => recent,
      set: (entries) => {
        recent = entries;
      },
    },
    view: {
      current: () => view,
      reset: () => {
        view = null;
      },
    },
    initialPlayerId: null,
    render: (next) => {
      state = next;
    },
  });
  session.attach();
  session.reconcile();

  return {
    session,
    connection,
    history,
    state: () => state ?? session.getState(),
    recent: () => recent,
    setView: (next: GameView | null) => {
      view = next;
    },
    lobbyRefreshes: () => lobbyRefreshes,
    sent: () => connection.sent.map((command) => command.name),
    clearSent: () => {
      connection.sent.length = 0;
    },
  };
}

test("entering a game retakes the seat this browser last held there", () => {
  const t = setup({ path: "/durak/g1", recent: [recentPlayer("g1", "P2")] });

  assert.equal(t.state().gameId, "g1");
  assert.equal(t.state().playerId, "P2");
  assert.deepEqual(t.connection.sent, [
    {
      name: "game:join",
      args: [{ gameId: "g1", playerId: "P2" }],
    },
  ]);
  assert.equal(t.recent()[0]?.lastPlayerId, "P2");
});

test("entering a game without a remembered seat watches it", () => {
  const t = setup({ path: "/durak/g1" });

  assert.equal(t.state().playerId, null);
  assert.deepEqual(t.connection.sent, [
    { name: "game:watch", args: [{ gameId: "g1" }] },
  ]);
});

test("popstate to an unknown rules id leaves the game and shows the 404", () => {
  const t = setup({ path: "/durak/g1" });
  t.clearSent();

  t.history.pop("/nope/g9");

  assert.deepEqual(t.sent(), ["game:leave"]);
  assert.equal(t.state().gameId, "");
  assert.deepEqual(t.state().routeError, {
    kind: "GAME_NOT_FOUND",
    gameId: "g9",
    rulesId: "nope",
  });
  assert.equal(t.history.path(), "/");
});

test("popstate back to the lobby leaves the game and refreshes the lobby", () => {
  const t = setup({ path: "/durak/g1" });
  t.clearSent();

  t.history.pop("/");

  assert.deepEqual(t.sent(), ["game:leave"]);
  assert.equal(t.state().gameId, "");
  assert.equal(t.state().routeError, null);
  assert.equal(t.lobbyRefreshes(), 1);
});

test("popstate within the same game, such as a closed menu, keeps the seat", () => {
  const t = setup({ path: "/durak/g1", recent: [recentPlayer("g1", "P2")] });
  t.clearSent();

  t.history.pop("/durak/g1");

  assert.equal(t.state().gameId, "g1");
  assert.equal(t.state().playerId, "P2");
  assert.deepEqual(t.sent(), []);
});

test("not-joined replays the last join", () => {
  const t = setup({ path: "/durak/g1" });
  t.session.joinTable("g1", "durak", "P1");
  t.clearSent();

  t.connection.deliver("game:error", {
    message: "Not joined",
    code: "not-joined",
  });

  assert.deepEqual(t.connection.sent, [
    {
      name: "game:join",
      args: [{ gameId: "g1", playerId: "P1" }],
    },
  ]);
});

test("join-rejected forgets the seat so it is not retaken", () => {
  const t = setup({ path: "/durak/g1", recent: [recentPlayer("g1", "P2")] });
  t.setView({ rulesId: "durak" } as GameView);

  t.connection.deliver("game:error", {
    message: "Seat taken",
    code: "join-rejected",
  });

  assert.equal(t.state().playerId, null);
  assert.deepEqual(t.recent(), []);
});

test("the server counts as connecting until it first answers, then online or offline", () => {
  const t = setup({ path: "/" });
  assert.equal(t.state().connection, "connecting");

  t.connection.deliver("disconnect");
  assert.equal(t.state().connection, "offline");
  t.connection.deliver("connect");
  assert.equal(t.state().connection, "online");
  t.connection.deliver("disconnect");
  assert.equal(t.state().connection, "offline");
});

test("reconnecting to a vanished game shows the 404", async () => {
  const t = setup({ path: "/durak/g1", gameExists: false });
  t.clearSent();

  t.connection.deliver("disconnect");
  assert.equal(t.state().connection, "offline");
  t.connection.deliver("connect");
  await flushMicrotasks();

  assert.equal(t.state().connection, "online");
  assert.equal(t.state().gameId, "");
  assert.deepEqual(t.state().routeError, {
    kind: "GAME_NOT_FOUND",
    gameId: "g1",
    rulesId: "durak",
  });
  assert.equal(t.history.path(), "/");
  assert.deepEqual(t.connection.sent, []);
});

test("game-not-found from the server leaves the game and forgets it", () => {
  const t = setup({ path: "/durak/g1", recent: [recentPlayer("g1", "P2")] });

  t.connection.deliver("game:error", {
    message: "Game not found",
    code: "game-not-found",
  });

  assert.equal(t.state().gameId, "");
  assert.equal(t.state().routeError?.kind, "GAME_NOT_FOUND");
  assert.deepEqual(t.recent(), []);
});

test("a game's own address goes Home: games start from there", () => {
  const t = setup({ path: "/durak" });

  assert.deepEqual(t.connection.sent, []);
  assert.equal(t.state().gameId, "");
  assert.equal(t.history.path(), "/");
});

test("playing against bots asks for one start and sits where the server seated it", () => {
  const t = setup({ path: "/" });
  t.clearSent();

  t.session.playAgainstBots("bridge");
  assert.deepEqual(t.connection.sent, [
    { name: "game:start", args: ["bridge", undefined, { bots: true }] },
  ]);
  t.connection.deliver("game:start:success", {
    gameId: "g9",
    rulesId: "bridge",
    seatId: "P1",
  });

  assert.equal(t.state().playerId, "P1");
  assert.equal(t.state().startingRulesId, null);
  assert.equal(t.history.path(), "/bridge/g9");
  assert.ok(
    !t.connection.sent.some((command) => command.name === "game:set-seat-ai"),
    "the server seats the bots"
  );
});

test("back to Home leaves the table but keeps the seat, to continue later", () => {
  const t = setup({ path: "/durak/g1", recent: [recentPlayer("g1", "P2")] });
  t.clearSent();

  t.session.exit();

  assert.deepEqual(t.sent(), ["game:leave"]);
  assert.equal(t.recent()[0]?.lastPlayerId, "P2");
  assert.equal(t.state().gameId, "");
  assert.equal(t.state().playerId, null);
  assert.equal(t.history.path(), "/");
  assert.equal(t.lobbyRefreshes(), 1);
});

test("opening a table for the family sits this player down in the chosen seat", () => {
  const t = setup({ path: "/" });
  t.clearSent();

  t.session.openFamilyTable("bridge", "E");
  assert.deepEqual(t.connection.sent, [
    { name: "game:start", args: ["bridge", undefined, { seatId: "E" }] },
  ]);
  t.connection.deliver("game:start:success", {
    gameId: "g10",
    rulesId: "bridge",
    seatId: "E",
  });

  assert.equal(t.state().playerId, "E");
  assert.equal(t.history.path(), "/bridge/g10");
  assert.equal(t.recent()[0]?.lastPlayerId, "E");
  assert.ok(!t.sent().includes("game:watch"), "seated, not watching");
});

test("joining an open table takes the chosen seat at its address", () => {
  const t = setup({ path: "/" });
  t.clearSent();

  t.session.joinTable("g11", "durak", "P2");

  assert.equal(t.history.path(), "/durak/g11");
  assert.equal(t.state().playerId, "P2");
  assert.deepEqual(t.connection.sent, [
    { name: "game:join", args: [{ gameId: "g11", playerId: "P2" }] },
  ]);
});

test("fill with bots asks for the open seats of this table", () => {
  const t = setup({ path: "/durak/g1", recent: [recentPlayer("g1", "P2")] });
  t.clearSent();
  t.session.fillWithBots();
  assert.deepEqual(t.connection.sent, [
    { name: "game:fill-with-bots", args: [{ gameId: "g1" }] },
  ]);
});

test("a link from outside the app enters its game without adding history", () => {
  const t = setup({ path: "/" });
  t.clearSent();

  t.session.followLink("/durak/g7");

  assert.deepEqual(t.history.entries, ["/durak/g7"]);
  assert.equal(t.state().gameId, "g7");
  assert.deepEqual(t.sent(), ["game:watch"]);
});

test("seats arriving mark the game loaded until the game changes", () => {
  const t = setup({ path: "/durak/g1" });
  assert.equal(t.state().seatsGameId, null);

  t.connection.deliver("game:seats", { gameId: "g1", seats: [] });
  assert.equal(t.state().seatsGameId, "g1");

  t.history.pop("/");
  assert.equal(t.state().seatsGameId, null);
});

test("the viewer's game remembers whose turn it is, and keeps it on a rejoin", () => {
  const t = setup({ path: "/", recent: [recentPlayer("g1", "P2")] });

  t.session.noteProgress({
    gameId: "g1",
    currentPlayer: "P2",
    winner: null,
    piles: [],
    seats: [],
  });
  assert.equal(t.recent()[0]?.progress?.turn, "you");
  t.session.noteProgress({
    gameId: "g1",
    currentPlayer: "P1",
    winner: "P1",
    piles: [],
    seats: [],
  });
  assert.deepEqual(
    { ...t.recent()[0]?.progress, at: 0 },
    { turn: "them", finished: true, at: 0 }
  );

  t.session.openGame("g1", "durak");
  assert.equal(t.recent()[0]?.progress?.finished, true);
});

test("a game the viewer does not play in is not noted", () => {
  const t = setup({ path: "/", recent: [] });
  t.session.noteProgress({
    gameId: "g9",
    currentPlayer: "P1",
    winner: null,
    piles: [],
    seats: [],
  });
  assert.deepEqual(t.recent(), []);
});

test("someone not in the family plays against bots on the device", () => {
  const t = setup({ path: "/" });
  t.clearSent();

  t.session.playAgainstBots("bridge", "SEED", true);

  assert.deepEqual(t.connection.sent, [
    {
      name: "game:start",
      args: ["bridge", "SEED", { bots: true, onDevice: true }],
    },
  ]);
});

const FAMILY_REQUIRED = {
  key: "Sign in and join your family to play online.",
};

test("a link while signed out says so and keeps the game", () => {
  const t = setup({ path: "/durak/g1", recent: [recentPlayer("g1", "P2")] });

  // The gate answers every command; the second answer changes nothing.
  for (let i = 0; i < 2; i += 1) {
    t.connection.deliver("game:error", {
      message: FAMILY_REQUIRED,
      source: "app",
      code: "family-required",
    });
  }

  assert.equal(t.state().gameId, "");
  assert.deepEqual(t.state().routeError, {
    kind: "FAMILY_REQUIRED",
    gameId: "g1",
    rulesId: "durak",
  });
  assert.equal(t.history.path(), "/");
  assert.equal(t.recent()[0]?.gameId, "g1");
});

test("a save the device can't read is one message, and the game is kept", () => {
  const t = setup({
    path: "/durak/local-g1",
    recent: [recentPlayer("local-g1", "P1")],
  });
  const reason = {
    key: "This saved game could not be read. It stays on the device.",
  };

  t.connection.deliver("game:error", {
    message: reason,
    code: "save-unreadable",
  });
  t.connection.deliver("game:error", {
    message: "gone",
    code: "game-not-found",
  });

  assert.deepEqual(t.state().routeError, {
    kind: "SAVE_UNREADABLE",
    message: reason,
    gameId: "local-g1",
    rulesId: "durak",
  });
  assert.equal(t.recent()[0]?.gameId, "local-g1");
});

test("a refused new game ends the wait for it", () => {
  const t = setup({ path: "/" });
  t.session.openFamilyTable("bridge", "N");
  assert.equal(t.state().startingRulesId, "bridge");

  t.connection.deliver("game:status", {
    message: {
      key: "The server is busy right now. Try again in a little while.",
    },
    tone: "warning",
    source: "app",
  });

  assert.equal(t.state().startingRulesId, null);
});

test("giving up on a game being opened ignores the late answer", () => {
  const t = setup({ path: "/" });
  t.session.playAgainstBots("bridge");
  t.session.cancelStart();
  assert.equal(t.state().startingRulesId, null);

  t.connection.deliver("game:start:success", {
    gameId: "g7",
    rulesId: "bridge",
    seed: "S",
  });

  assert.equal(t.state().gameId, "");
  assert.equal(t.history.path(), "/");
});

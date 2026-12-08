import { test } from "node:test";
import assert from "node:assert/strict";
import "../backend/src/game-data-fs.js";

// Session modules read configuration on import; keep Supabase off.
process.env.SUPABASE_IDENTITY_ENABLED = "false";
process.env.SUPABASE_AUTOSAVE_ENABLED = "false";

const state = await import("../backend/src/state.js");
const tables = await import("../backend/src/session/tables.js");
const presence = await import("../backend/src/session/presence.js");
const seating = await import("../backend/src/session/seating.js");
const holders = await import("../backend/src/session/seat-holders.js");

let gameCount = 0;
function newGame(): string {
  gameCount += 1;
  const created = tables.createTable("crazy-eights", `SEATING-${gameCount}`);
  assert.ok(created.ok);
  return created.gameId;
}

const user = (userId: string) => ({ userId, guestId: null });
const guest = (guestId: string) => ({ userId: null, guestId });

function presenceOf(gameId: string, seatId: string) {
  const seat = state
    .projectState(gameId)!
    .players.find((p) => p.id === seatId)!;
  return presence.seatPresence(gameId, seat);
}

function takeSeat(
  connectionId: string,
  gameId: string,
  seatId: string,
  identity: { userId: string | null; guestId: string | null }
) {
  return seating.takeSeat(connectionId, {
    gameId,
    seatId,
    identity,
  });
}

function isBot(gameId: string, seatId: string) {
  return state.projectState(gameId)?.players.find((p) => p.id === seatId)?.bot;
}

test("a seat cannot be handed to a bot while a human sits in it", async () => {
  const gameId = newGame();
  assert.ok(takeSeat("human", gameId, "P1", guest("guest-human")).ok);

  const outcome = await seating.setBot({
    gameId,
    seatId: "P1",
    bot: true,
  });

  assert.equal(outcome.ok, false);
  assert.deepEqual(!outcome.ok && outcome.message, {
    key: "Someone is sitting there, so a bot can't take the seat.",
  });
  assert.equal(isBot(gameId, "P1"), false);
});

test("the last seat a person can take is not handed to the backend AI", async () => {
  const gameId = newGame();
  const toAi = (seatId: string) =>
    seating.setBot({ gameId, seatId, bot: true });

  assert.ok((await toAi("P2")).ok);
  const outcome = await toAi("P1");

  assert.equal(outcome.ok, false);
  assert.deepEqual(!outcome.ok && outcome.message, {
    key: "At least one seat needs a person.",
  });
  assert.equal(isBot(gameId, "P1"), false);
});

test("a seat stays its holder's when they leave; they are away until they come back", () => {
  const gameId = newGame();
  assert.equal(presenceOf(gameId, "P1"), "open");
  assert.ok(takeSeat("first", gameId, "P1", user("user-anna")).ok);
  assert.equal(presenceOf(gameId, "P1"), "here");

  seating.connectionLost("first");
  assert.equal(presenceOf(gameId, "P1"), "away");
  const refused = takeSeat("other", gameId, "P1", user("user-pekka"));
  assert.equal(refused.ok, false);
  assert.deepEqual(!refused.ok && refused.message, {
    key: "Someone else is sitting there.",
  });

  assert.ok(takeSeat("again", gameId, "P1", user("user-anna")).ok);
  assert.equal(presenceOf(gameId, "P1"), "here");
});

test("a bot seat has no presence, and a bot keeps the seat for its holder", async () => {
  const gameId = newGame();
  assert.ok(takeSeat("anna", gameId, "P1", user("user-anna")).ok);
  assert.ok(takeSeat("pekka", gameId, "P2", user("user-pekka")).ok);
  seating.leave("pekka");

  assert.ok((await seating.setBot({ gameId, seatId: "P2", bot: true })).ok);
  assert.equal(presenceOf(gameId, "P2"), undefined);
  assert.equal(holders.holderOf(gameId, "P2")?.userId, "user-pekka");
  assert.equal(takeSeat("other", gameId, "P2", user("user-b")).ok, false);

  const identity = user("user-pekka");
  assert.ok(await seating.returnToHolder({ gameId, seatId: "P2", identity }));
  assert.ok(takeSeat("pekka", gameId, "P2", identity).ok);
  assert.equal(presenceOf(gameId, "P2"), "here");
});

test("a person holds one seat in a game: taking another frees the first", () => {
  const gameId = newGame();
  assert.ok(takeSeat("tab", gameId, "P1", guest("guest-moving")).ok);
  assert.ok(takeSeat("tab", gameId, "P2", guest("guest-moving")).ok);
  assert.equal(presenceOf(gameId, "P1"), "open");
  assert.equal(presenceOf(gameId, "P2"), "here");
});

test("a newer connection displaces the older one in the same seat", () => {
  const gameId = newGame();
  assert.ok(takeSeat("old-tab", gameId, "P1", user("user-1")).ok);

  const outcome = takeSeat("new-tab", gameId, "P1", user("user-1"));
  assert.ok(outcome.ok);
  assert.equal(outcome.displaced, "old-tab");
  assert.equal(presence.getConnection("old-tab"), undefined);
  assert.equal(presence.seatOccupantId(gameId, "P1"), "new-tab");
  assert.equal(presenceOf(gameId, "P1"), "here");
});

test("signing out leaves the table and keeps the seat for the member", () => {
  const gameId = newGame();
  assert.ok(takeSeat("signed-in", gameId, "P1", user("user-a")).ok);

  assert.deepEqual(seating.signOut("signed-in").seatsChanged, [gameId]);
  assert.equal(presence.getConnection("signed-in"), undefined);
  assert.equal(presenceOf(gameId, "P1"), "away");
  assert.equal(takeSeat("other", gameId, "P1", user("user-b")).ok, false);
});

test("a signed-in seat shows the player's family name, never their e-mail, also while away", () => {
  const gameId = newGame();
  assert.ok(
    seating.takeSeat("named", {
      gameId,
      seatId: "P1",
      identity: { userId: "user-named", userName: "Mummo", guestId: null },
    }).ok
  );
  assert.equal(presence.seatOwnerLabel(gameId, "P1"), "Mummo");
  seating.connectionLost("named");
  assert.equal(presence.seatOwnerLabel(gameId, "P1"), "Mummo");

  assert.ok(takeSeat("unnamed", gameId, "P2", user("user-unnamed")).ok);
  assert.equal(presence.seatOwnerLabel(gameId, "P2"), "Family member");
});

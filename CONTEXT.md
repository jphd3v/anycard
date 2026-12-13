# AnyCard

AnyCard is a persistent, event-sourced universal card-game engine. Backend rule modules implement individual games as plugins; the frontend renders game state generically with no knowledge of specific games.

## Language

**Seat holder**:
The person a seat belongs to: whoever sat down there first keeps it for the life of the game, through reloads, lost connections and server restarts. A signed-in family member (by user id), or a browser (by its guest id) on a server with sign-in off. Members' seats are saved with the game (`anycard.game_players`). A seat nobody holds is open. A bot given a held seat only stands in: the holder keeps the seat and gets it back on return (`backend/src/session/seat-holders.ts`).
_Avoid_: seat claim, host (both removed: there is no expiry and nobody owns a game)

**Seat Order**:
A game's physical clockwise seating arrangement, as declared by that game's own layout file (e.g. `rules/<game>/<game>.layout-landscape.json`). Not necessarily the same order seat ids happen to appear in `state.players` — a rule module must declare its own canonical seat order (see `backend/src/rules/util/turn-order.ts`) rather than assume array order is seating order. Confusing the two produced a live turn-order bug in both Shithead and Ristiseiska (see `docs/adr/0003-shared-turn-order-seam.md`). A game whose players change places during a match (Skruuvi between sets) gives its current Seat Order in the view (`deriveSeatOrderForView`, `GameView.seatOrder`); the table then draws each seat at its new place while the seat id, hands and scores stay with the player ([ADR 0008](docs/adr/0008-games-move-players-by-seat-order.md)).
_Avoid_: player order, array order (as a stand-in for seat order — they coincide only by luck)

**Intent pipeline**:
The single path by which a game's event log changes. Every intent, whether from a player's socket or a backend AI turn, is queued per game and runs the same steps: authorize, map view card ids to engine ids, pre-validate, rule-validate, apply engine events, run the turn-deadlock self-check, notify viewers, schedule the next AI turn. Resets, fatal errors and seat control changes (who runs a seat: a person or a bot) share the queue; seat control stays outside the log but is ordered with intents and followed by the same deadlock check. Broadcasting state never writes to the log (`backend/src/session/intent-pipeline.ts`).
_Avoid_: intent handler (the old name of the duplicated AI-only copy)

**Intent step**:
What one engine-id intent does to a game, computed without touching any store: pre-validate, rule-validate, parse and attribute the engine events, skip those that don't fit, fold the rest. It returns a rejection or the applied events with the state after each. The **Intent pipeline** commits the result as one change; the integration runners call the same step, so scenarios run exactly the checks a live game does (`backend/src/intent-step.ts`).

**Derived display**:
A game's action buttons and scoreboards computed from the state a move leaves, by the game's `deriveDisplay` hook, and set by the **Intent step** after the module's own events. A game with the hook never emits `set-actions` or `set-scoreboards` itself. Joker, Scopa and Pinnacola still emit by hand, because what they show is a snapshot at chosen moments.

**Viewer projection**:
What one viewer may see of a game: a connection, or a seat's AI. Per-viewer card ids (piles, rulesState, legal intents, AI candidates and events all go through one translator), face-down cards in piles hidden from the viewer, redacted animation events and move labels, actions limited to legal ones. A seat's AI gets the same projection a human in that seat would. All hidden-information guarantees live here (`backend/src/view-projection.ts`, platform-free; the server supplies connection context through `backend/src/session/viewer-projection.ts`).
_Avoid_: broadcast (that is delivery, which the socket adapter does)

**Presence**:
Which live connections are in which game, as a seat occupant or a watcher choosing a free seat. Distinct from a **Seat holder**: presence is the current connection, a holder keeps the seat while away. Each person's seat shows as here, away or open in the view (`SeatView.presence`); bot seats show nothing.
_Avoid_: player registry

**Seating**:
Who controls each seat — its **Seat holder**, whether they are connected (**Presence**), or a bot — kept consistent by one module (`backend/src/session/seating.ts`). Its operations (take a seat, leave, connection lost, give up your own seat, hand a seat to a bot, sign out) return outcomes the socket adapter turns into messages. A bot seat has no occupant, and a holder only when the bot stands in for an away player; changes to the bot flag run in the **Intent pipeline**'s queue.
_Avoid_: seat ownership (that is the Seat holder alone)

**Kept games**:
Every game written after each change and restored by replaying its moves, under one policy whatever the store (IndexedDB on the device, Supabase online): a record this version can't read is left as it is, one that replays only in part is copied aside before anything shorter is written ([ADR 0006](docs/adr/0006-games-are-kept-and-replayed.md), `backend/src/session/kept-games.ts`).
_Avoid_: autosave, online saves vs device saves (as two policies)

**Table actions**:
Who may act in a game beyond **Seating**: submit an intent as a seat (a player for their own seat) or restart it (anyone seated) (`backend/src/session/table-actions.ts`).

**Table host**:
What every table message does, whichever transport carries it: the server's sockets or the device's worker. It parses the message, runs **Seating**, **Table actions** and the **Intent pipeline**, and says what to send to whom; the transport is an adapter (`backend/src/session/table-host.ts`). Who a connection is stays with the socket adapter, which also enforces the family gate and the rate limits; what they are (which messages need a family member, how many moves, new games and restarts a connection may send) is decided by `backend/src/session/table-policy.ts`, which knows no sockets.
_Avoid_: local table (as a second implementation; `localTable.ts` is only the worker's transport)

**Table**:
A game as the family finds it: its seats, persistence metadata and progress. There are no table ids apart from the game id, and no demo or public tables: a table with a free seat is listed as an **Open table** on Home. The table module owns every per-game cache outside the event log and clears them all when the game leaves memory (`backend/src/session/tables.ts`).
_Avoid_: room (removed as a product concept; the socket.io room named by the game id is only transport)

**Game session**:
The frontend's side of being at a **Table**: which game the client is in, its seat or watcher role, and the URL that names it. Every way in or out (address bar, back button, Home, opening or joining a table, a link from outside the app, a vanished game, a reconnect) goes through one module (`frontend/src/session/gameSession.ts`). Which game screen shows and the game's summary (seed, save details) are decided from it in one place (`frontend/src/session/gameScreen.ts`).

**Account**:
Who this player is and how they sign in, as the frontend reads it: guest or signed in, the sign-in form's state, whether the family still has to be joined and the name the family knows them by. Built once from the identity session and the family status, and read where it is needed (`frontend/src/session/AccountContext.ts`). Not the **Seat holder**: that is who a seat belongs to.

**Table entry**:
How the frontend arrives at a table, as one lifecycle that App only renders (waiting for the route, cancelling, a link, the first deal): the first deal of a game against bots (made once the table's layout is drawn, so the cards fly), where Play leads (a family table or bots on the device) and whether a link to a game seats the visitor (`frontend/src/session/tableEntry.ts`, `createTableEntry`). Distinct from the **Game session**, which holds where the client is.

**Open table**:
A family table with someone seated and at least one free seat, listed on Home for the family to join (`backend/src/session/open-tables.ts`, `family:tables`). It deals by itself once its last seat is taken or filled with bots.

**Pile properties**:
What the rules set on piles during play (a layout, a caption such as who played the trick's cards), as one map. A `set-pile-properties` event replaces the whole map, so a game that changes one pile's property writes the others back with it (`rules/util/tricks.ts`).

**Table link**:
What the drawn table tells the view presenter that it cannot read from the game's view: which piles it draws off its layout and which it keeps out of sight at a seat. One report, replaced as the table changes and withdrawn when it goes; the presenter reads it when it animates. What the presenter puts on the table comes back through its own hooks, so neither side writes the other's state (`frontend/src/presenter/tableLink.ts`, `presented.ts`).
_Avoid_: shared atoms between the table and the presenter

**Payload queue**:
The presenter's sequencing of server states: queued in order, each shown to its end before the next, outdated by a reset, cut to the newest by a skip. The presenter decides what showing a state does (`frontend/src/presenter/payloadQueue.ts`).

**Table layout**:
The layout as drawn for this viewer: the game's layout file for the screen orientation, rotated so the viewer's seat sits at the bottom (unless the layout sets `autoRotate: false`). Resolved once by `frontend/src/table/useTableLayout.ts`; the board, the view presenter and the widget policy all read it. A widget (`actions`, `scoreboards`) is **docked** when the table layout gives it a zone; otherwise it lives only in the header panels.

**Resolved pile**:
A pile as this viewer's table draws it: its fan direction, whether it is a hand (the layout file's `isHand`, never the pile id), its sort and sorted cards, and whether it may be reordered. Decided once (`frontend/src/table/resolvePile.ts`) and read by the board, card sizing, the view presenter and transitions.

**Table intents**:
Every way a viewer acts on the table — moving or reordering cards, pressing an action, starting a deal, restarting — under one policy: nothing for a seat the AI runs, card moves wait for the seat's turn, intents are matched against the server's legal intents, and card moves show optimistically while the server evaluates them (`frontend/src/table/tableIntents.ts`).

**Game log** (frontend):
What the log panel shows: the server's move-by-move game log, grouped by turn. One module fetches, appends and clears it, whichever way the panel is opened or the game moves on (`frontend/src/session/gameLog.ts`). Distinct from the backend's game record (the event log itself).

**Table chrome**:
The panels around the board — game menu, scoreboard, game log — and the attention cues that open them. One module opens and closes them, sends the Scores choice to the **docked** copy when there is one, and cancels every pending close when the viewer leaves or switches games (`frontend/src/table/tableChrome.ts`).

**Outcome**:
How a finished game ended: seats or teams that won, those left with the loss, or a tie. A game is over when it has one, and a tie is over too; `winner` on a state or view is only the name the game gave its result (null for a tie and while the game runs), so nothing asks it whether the game ended. Events from before outcomes existed read through the same module (`shared/outcome.ts`).
_Avoid_: winner string (as the test for "over")

**Platform**:
The device the frontend runs on, behind one module (`frontend/src/platform/`): a browser, where it does nothing, or the Android app, where it calls the Capacitor plugins. Native code is reached only through it ([ADR 0007](docs/adr/0007-native-code-only-behind-a-platform-module.md)).

**Lifecycle**:
A game's place in its deal/round cycle (`hasDealt`, `awaitingStart`, `isContinuation`), derived from conventional `rulesState` fields by `shared/lifecycle.ts`, which backend and frontend both call, so neither reads those fields itself.

## Decisions

- **Simplify before adding.** Prefer deleting a concept to supporting it.
- **No backwards compatibility for old data**, but every game played is kept and replayed on newer versions ([ADR 0005](docs/adr/0005-versioned-saves-without-migration.md), [ADR 0006](docs/adr/0006-games-are-kept-and-replayed.md)).
- **Bots are deterministic code**, generic for every game, never an LLM.
- **The engine sits behind the wire.** The frontend sends the same messages to the server online and to a Web Worker on the device offline; only the worker entry imports engine or rule code. The frontend never imports rules or game code.
- **Offline play targets Android.** Web offline delivery is not built, and nothing may prevent adding it.
- **Online play requires sign-in and the family code.** The server stays authoritative, so clients never see hidden cards.
- **A check that is not in `npm run verify` protects nothing**, so every deterministic check runs there.

## Deferred

Web offline delivery, several people playing a hidden-hand game on one device, play between devices without a network, public matchmaking and rooms, push notifications, iOS, and game administration. Keep game ids stable and navigation destinations explicit, so shortcuts or default games can be added later.

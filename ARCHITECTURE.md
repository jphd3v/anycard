# Universal Card Game Engine – Architecture

This repository implements a **universal, event-sourced card game engine**.

[Table design guidance](docs/table-design.md) defines the agreed presentation
direction and visual review criteria. Its proposed layout capabilities are not
implemented contracts; the frontend section below describes current behaviour.

Durable product decisions and deferred work are listed in
[CONTEXT.md](CONTEXT.md).

The [save versioning decision](docs/adr/0005-versioned-saves-without-migration.md)
governs save formats: saves carry a version and are not migrated.

- `AGENTS.md` – short, “just do this” instructions for agents.
- `ADDING_NEW_GAME.md` – strict, step-by-step instructions for adding a new game.
- `ARCHITECTURE.md` (this file) – how the engine works internally.

If you’re changing the engine, debugging tricky behaviour, or designing new
features, read this end-to-end.

---

## Table of Contents

- [0. What lives where (big picture)](#0-what-lives-where-big-picture)
- [1. Stateless rule contract (pre-move model)](#1-stateless-rule-contract-pre-move-model)
- [2. Life of a move](#2-life-of-a-move-request--rules--events--view)
- [3. ValidationState: what rules can see](#3-validationstate-what-rules-can-see)
- [4. Engine events: the only way to change state](#4-engine-events-the-only-way-to-change-state)
- [5. The UI trinity: rulesState, actions, scoreboards](#5-the-ui-trinity-rulesstate-actions-scoreboards)
- [6. Game configuration and per-game files](#6-game-configuration-and-per-game-files)
- [7. Bot seats](#7-bot-seats)
- [8. AI players and legal intent enumeration](#8-ai-players-and-legal-intent-enumeration)
- [9. Recap: history in `rulesState`](#9-recap-history-in-rulesstate)
- [10. AI Contract and Types](#10-ai-contract-and-types)
- [11. Multi-Round Games and Deterministic Shuffling](#11-multi-round-games-and-deterministic-shuffling)
- [12. Common pitfalls](#12-common-pitfalls)
- [13. Development and debugging tools](#13-development-and-debugging-tools)
- [14. Design Philosophy: Explicit Intent over Automation](#14-design-philosophy-explicit-intent-over-automation)
- [Appendix A: Supported card game profile](#appendix-a-supported-card-game-profile-constraints)

---

## 0. What lives where (big picture)

### Frontend

- Renders a `GameView` plus a layout JSON.
- Sends `ClientIntent`s when the player drags cards or clicks buttons.
- Has **no game-specific logic**; it doesn’t know what “Durak” or “Bridge” is.
- `frontend/src/session/gameSession.ts` owns which game the client is in:
  entering it from the URL, the back button or Home, opening a table for the
  family (`openFamilyTable`), sitting down at an open one (`joinTable`),
  starting a game against bots, filling open seats with bots, going back to
  Home with the seat kept, and getting the seat back after a reconnect. A
  game's own address (`/<rulesId>`) goes Home. Callers use its verbs and read its state; it reaches the
  browser through ports (the server connection, a history port and the lobby
  fetches), so tests drive it with `memoryConnection`. It handles the game
  events itself (`game:seats`, `game:start:success`) and reacts to
  `game:error` by its `code` (`game-not-found`, `not-joined`, `join-rejected`,
  `family-required`, `save-unreadable`, see `GameErrorCodeSchema`), never by
  message text. A missing game is forgotten; a table that needs the family or
  a device save that can't be read is left with a message and kept. `useGameSession.ts`
  binds it to the browser and mirrors the game into atoms.
- A game against bots ("Play now") is one `game:start` with `bots`: the
  Table host seats the player in the first seat and gives every other seat
  to a bot, and `game:start:success` names the player's seat. The client
  deals when the table first shows, so the player sees the cards fly:
  `session/botDeal.ts` decides from the view that the viewer holds a seat
  and every other seat is a bot. A game against bots left before its first
  deal deals the same way when it is opened again.
- `frontend/src/session/gameScreen.ts` decides, from the game session's state
  and the current view, which game screen shows (sitting down in the first
  free seat for someone who opened a game's address without a seat, loading until the game's seats or view arrive, the table,
  or returning to it) and summarizes the game (seed, save details) for the
  in-game menu. A seated player is at the table also while it waits for
  people: the turn bar says how many (`table/waiting.ts`) and offers Fill
  empty seats with bots, and an open seat's pod moves the viewer there
  before the deal (`table/seatChoice.ts`).
- Small screens (phones in either orientation) arrange the table by pile
  role instead of the grid layout (`components/RoleTable.tsx`):
  `table/roleArrangement.ts` puts each other player at the edge of the table
  (top, left or right) where the game's layout places that seat's zone
  (`table/seatEdges.ts`, which also seats the game sheet's preview),
  turned a quarter at a time so the viewer's zone is at the bottom, as the
  grid layout is turned on larger screens. Seats the layout does not place,
  and every seat when the layout puts all seats in one row, sit across the
  top in playing order. Stock, discard and cards in play go in the middle,
  between the side seats, and the viewer's own cards and hand at the bottom;
  won cards become a count on their seat. A seat at the side shows only its
  name there: its face-up hand and laid-down cards go in the band at the top,
  under its name, on its side of the band. Another seat's face-up hand is
  drawn at the viewer's hand card size, fanned sideways. A hand the viewer cannot see is drawn
  small and clipped out of sight at its seat, so a card played from it or
  drawn into it travels to or from the seat instead of fading. On every screen, empty laid-down and
  tableau places show only where the viewer can play now
  (`table/emptyPlaces.ts`), as a real table has no empty slots laid out. On
  a small screen the viewer's empty hand is not drawn either; their pod
  stands at the bottom instead. `table/roleTablePlan.ts` decides from the
  arrangement and the table's shape how the middle's piles are laid out
  (rows, and a capture or trump place standing aside), whether a seat's
  piles keep the layout's grid, and which piles are kept out of sight;
  `RoleTable` only draws it. `table/roleTableSizes.ts` sizes each area, the
  hand largest; its middle gaps reach `index.css` as the variables
  `--middle-row-gap` and `--middle-column-gap`, so they are set once. Larger screens use the game's grid layout, with the
  viewer's hand sized to its own zone; `table/compactRails.ts` decides its
  track sizes (a folded opponent hand shrinks to a rail, the viewer's own row
  grows) and `GameRoot` only draws them. `table/turnPrompt.ts` writes the line
  under the table that says whose turn it is and what the viewer can do;
  notices (a refused move, a failed save) pile up just above that line,
  newest nearest it, until each closes or is tapped. On a small screen the
  open actions panel (a bidding box) sits at the bottom of the middle's room,
  between the side seats and just above the hand. If the bids leave too
  little room for a lone stack, it sits beside the top seat. A taller panel
  scrolls within the middle. Both tables publish the middle's bounds as
  `--table-middle-*` variables through `hooks/useMiddleRoom.ts`. `GameShell`
  publishes the open panel's height (`actionsPanelHeightAtom`), and
  `roleTableSizes` fits the middle's cards in the room above it, lifting them
  only as far as they must go to clear it; on a phone
  on its side its grid lays two rows side by side (`ActionsGrid` `fold`), as
  on any screen wider than tall. On a larger screen's grid the open panel
  centres on the band between the middle's cards and the first cards or seat
  below them (`table/panelRoom.ts`), so it covers nothing; while that band is
  too short for it, it centres on the zones that hold no hand. `GameRoot`
  shares that room through the same variables. Other seats' card moves get no callout, since
  the card is seen moving; their choices (bids, passes) do.
- `frontend/src/table/useTableLayout.ts` resolves the table layout once: it
  fetches the layout file for the rules and orientation, rotates it for the
  viewer's seat (`utils/layoutRotation.ts`) and says which widgets are docked
  on the table. The board, the view presenter and the header panels read
  that one result. `table/widgetAttention.ts` is the pure policy for the
  header panels (open the scoreboard at a round's end, highlight docked
  actions when only actions are legal, highlight the docked copy instead);
  `useWidgetAttention.ts` steps it on each change, counting actions the turn
  bar shows (`table/barActions.ts`) as docked, since they are on screen.
  When more actions are legal than the bar holds, or the grid is flagged
  `keypad` (Bridge and Skruuvi bids), the actions panel (a bidding box) is
  open. A keypad stays open from the first bid to the last, whoever's turn
  it is, with the bids that are not available dimmed (the grid keeps every
  cell; `filterActionsByLegalIntents` only disables them) and the viewer's
  hand stepped back; it closes when the auction ends. On the viewer's turn
  it waits for the deal to finish, and it waits for a passing announcement
  to fade; it has no button or timer of its own (`actionsNeedPanel`).
  The table has one menu button over the cloth, with no header bar or side
  rail. The menu opens Rules, Scores and Game log, and offers sorting for the
  viewer's own hands. Game ID and seed sit under Advanced options.
  Card designs (friendly names, with artists and licences in About),
  sounds and click/drag are in Settings, the same sheet as from Home.
- The menus are sheets layered over what opened them, kept in the address's
  hash by `components/Home/useMenuRoute.ts`: a base screen and the layers
  over it (`#games/<id>/rules`, `#settings/about`, `#menu/settings` at a
  table). Each layer is one history entry, so Back, the close button, Escape
  and the scrim all close the top layer, and focus returns to its opener.
  `useTableMenuHistory.ts` keeps the table's menu and its `#menu` entry in
  step; the game session ignores Back and Forward within the same table.
  `table/tableChrome.ts` carries the policy's commands out and owns the
  panels around the board (game menu, scoreboard, game log): it opens and
  closes them, routes the menu's Scores choice to the docked copy when there
  is one, and owns every pending close, so leaving or switching games cancels
  them all. It reaches the browser through a clock and a panel
  port, so tests drive it with a fake clock.
- `frontend/src/table/resolvePile.ts` decides how a pile is drawn for this
  viewer: its fan (a layout the rules set during play beats the layout file,
  which beats a plain stack), whether it is a hand (only the layout file's
  `isHand` says so, never the pile id), the sort in effect and the sorted
  cards, and whether it may be reordered; a caller that draws a pile in
  another fan (the role table's stacks) passes it as an override, so the
  sort sees the fan the pile is drawn in. Only the viewer's own hands use
  their selected sort; opponents keep the layout's default. The board, card
  sizing, the view presenter and pile transitions all read it.
- `frontend/src/table/tableIntents.ts` is how a viewer acts on the table:
  dropping or clicking a card onto a pile, reordering a hand, pressing an
  action (on the table or in a header panel), starting a deal and
  restarting. Components turn DOM and drag events into its calls; it applies one policy to all of them (nothing for a seat
  the AI runs, card moves wait for the seat's turn, intents matched against
  the server's `legalIntents`, card moves shown optimistically while the
  server evaluates them, a restart deals the first hand when this viewer may
  start). It reaches out through the server connection and the view
  presenter, so tests drive it with `memoryConnection`; components get it
  from `TableIntentsContext`.
- `frontend/src/table/moveGesture.ts` is the gesture around a card move:
  which card is moving (the tapped one in tap mode, else the dragged one),
  where it may go, and playing a tapped card to a pile, which clears the
  choice. Piles, zones and the middle of a small table ask it, so they agree
  on targets; cards use only its tap choice.
- `frontend/src/session/gameLog.ts` owns the game log panel's data: the
  server's game log, fetched when the panel opens, refreshed after moves
  while it is open, and cleared when a game ends, a new game deals its first
  hand or the viewer leaves. State sits behind a store port (atoms in
  `useGameLog.ts`, a plain object in tests). `session/readableLog.ts` turns
  the entries into the lines players read (a deal in one line, moves named
  with the table's pile names, engine bookkeeping left out);
  `session/gameLogText.ts` is the plain-text copy with every entry and its
  time, shared by the log sheet and the error screen.
- `frontend/src/session/identitySession.ts` owns who this browser plays as
  (guest or signed-in account): sending the emailed sign-in code, checking
  it, signing out and the sign-in form's message, behind an `IdentityPort`
  (Convex Auth in the browser, a fake in tests). `session/incomingLinks.ts`
  handles links that open the app from outside (Android App Links to a game,
  `/<rulesId>/<gameId>`): it hands their path to the game session.
- `frontend/src/connection/serverConnection.ts` is the port to the server:
  `send` a command, `request` an acknowledged one, `subscribe` to connection
  changes and server events. Incoming payloads are checked against
  `shared/schemas.ts` at the seam (state payloads only by their envelope);
  malformed ones are dropped, except a malformed `game:error`, which arrives
  as a generic error. Adapters: Convex (`convexConnection.ts`, the default
  `serverConnection`: a reactive query of the table as its viewer sees it, and
  a mutation per command), the engine worker for play on the device
  (`localConnection.ts`, messages in `localProtocol.ts`) and in memory for
  tests (`memoryConnection.ts`).
- `frontend/src/worker/` is the only frontend code that may import
  `backend/src` (`scripts/eslint-boundaries.js`). `engine.worker.ts` bundles
  every game's `rules/` files as the game data source and runs the
  Table host (`backend/src/session/table-host.ts`) behind a transport of
  its own (`localTable.ts`): the device is the one connection, holding its
  seat under a device identity, so Seating, Table actions and the Intent
  pipeline answer it as they would answer any connection. Seats don't name
  their holder there, and one game is in memory at a time; the one the device
  moves away from stays in its save.
  `test/server-worker-parity.test.ts` plays every registered
  game on the in-memory session modules (`backend/src/session/`) and replays
  it on the local table, and requires every seat's view and legal intents to
  match after each move, and both to refuse the same seat changes with the
  same message. `test/convex-games.test.ts` plays games through the Convex
  functions under `convex-test`.
- `frontend/src/connection/connection.ts` chooses the connection once at
  startup and is the only place the app gets `serverConnection` from: the
  local connection when the page opens with `?offline=1` or in an Android
  app with no server URL; otherwise a routed connection
  (`routedConnection.ts`) with the Convex client and the local engine behind it.
  Someone not in the family plays against bots on the device: Play starts
  the game with `onDevice`, and from then on its `local-…` id sends every
  command for it to the worker, while sign-in, the family and online games
  stay on Convex. The game list and each game's definition come from
  the worker too, so Home never waits for the server; the Convex deployment
  serves neither. While a game on the device is open, Convex coming and going
  does not reach the app.
- The session holds one connection state, `connecting`, `online` or
  `offline` (`connectionAtom`): connecting until the WebSocket is open and
  the sign-in has settled, offline when it drops, fails to connect or is cut
  off before it opens. The Convex client keeps retrying. The app shows a state only once it has lasted 1.5 s
  (`hooks/useShownConnection.ts`). What the server says about
  games (the active ones, whether one exists, its settings) comes through
  `connection/onlineGames.ts`, which answers "none" offline and for games on
  the device, so callers never check which case they are in. A game's place
  is its id: `connection/gamePlace.ts` makes device ids and tells them apart. `?offline=1` lasts for
  the browser tab's session (`sessionStorage`).
- The local table keeps every game in IndexedDB (`worker/saveStore.ts`),
  through the Kept games module
  (`backend/src/session/kept-games.ts`), and restores a game when someone
  opens it. A save is never discarded
  ([ADR 0006](docs/adr/0006-games-are-kept-and-replayed.md)).
  `session/gameEvents.ts` routes game events to the session and owns the
  rollback policy: every game error and every rejected intent rolls back the
  optimistic move. Game data comes through the port too: `games:list` (the
  catalog) and `game:definition` (one game's meta, landscape and portrait
  layouts, rules markdown, and its seats (each with the piles it owns,
  hand first) and partners from the initial state, cached per page load in `connection/gameDefinitions.ts`), answered by `backend/src/game-definitions.ts`
  from `rules/`. The online games Home lists ("my games", open tables) are
  Convex queries, reached through `connection/onlineGames.ts`.
- The Convex deployment serves the built frontend (`frontend/dist`) from its
  static hosting, at `https://<name>.convex.site`; the app talks to the same
  deployment's API at `https://<name>.convex.cloud` over a WebSocket. The
  address comes from `VITE_CONVEX_URL` at build time (`connection/serverUrl.ts`;
  `npm run deploy` sets it for the web build). In development Vite serves the
  app and it talks to a local Convex backend at `http://127.0.0.1:3210`. The
  Android app, loaded from the WebView's own origin, is built with
  `VITE_CONVEX_URL` too, or takes a deployment address under Settings,
  Advanced options. Without an address the app plays on the device only.

### Backend core

The engine and the session modules below are plain TypeScript with no Convex
imports. The device's worker runs them, with `state.ts` as its in-memory
store. Online, the Convex functions in `convex/` wrap the same engine pieces
(the intent step, view projection, `table-rules.ts`) and keep each game in
the database instead; see "Online backend (Convex)" below.

- Keeps one record per `gameId` in `state.ts`: initial state, **event log**
  (`GameEvent[]`), seat control (who runs each seat: a person or a bot),
  executed-intent journal and view salt (`getGameHistory`).
- Rebuilds the current `GameState` by folding events (`projectState`) and
  laying seat control over the players. Applying and folding events is pure
  engine code in `event-application.ts`, which checks card conservation after
  every event. The store itself is platform-free: the host passes its limits
  and logger to `configureGameStore`. The fold is cached: appended events are
  folded onto it, so a move costs the same late in a long match as early, and
  any other change to the log or initial state drops it; a seat control
  change reuses it. The result is shared
  by all callers, so it is frozen; the human turn number is derived from the
  same log, so a live game and its restored save agree.
- Saves keep backend-AI seats.
- Closing or trimming a game drops the record and fires `onGameClosed` once;
  modules with their own per-game caches subscribe to it.
- Dispatches to **game plugins** but is otherwise game-agnostic.
- `backend/src/session/` holds the game-session modules:
  - `intent-pipeline.ts` – the only path that changes a game's event log.
    Human moves and bot turns both call
    `submitIntent`; it serializes work per game, maps view card ids to engine
    ids, runs the intent step (`backend/src/intent-step.ts`: pre-validation,
    the rule module, event checks and the fold), appends the events in one
    change, logs the move and schedules the next AI turn. Resets and fatal
    errors go through the same per-game queue.
  - `notifier.ts` – the `SessionNotifier` port: every message the session and
    AI modules send to clients (state changes, toasts, global status) goes
    through it. The Table host implements it; tests
    install an in-memory recorder (`test/session.test.ts`,
    `test/ai-decision.test.ts`).
  - `viewer-projection.ts` – the server's side of the Viewer projection:
    supplies the game's log, view salt and metadata, plus who sits in each
    seat and whether they are at the table (`SeatView.presence`: here, away,
    or open; nothing for bots), to the platform-free
    `backend/src/view-projection.ts`. That module turns state plus the events
    just applied into one viewer's payload (`projectChange`), or a seat's AI
    view and legal intents (`projectSeat`): per-viewer card ids through one
    translator, hidden cards, rulesState card ids, redacted animation events
    and move labels, and actions limited to legal intents.
  - `presence.ts` – live connections: who sits in which seat of which game,
    and watchers who see a game's free seats before sitting down (the join
    sheet). There are no spectators: every table has at least one person in
    a seat, and `setBot` refuses to hand the last such seat to a bot.
    The core projection builds a seatless public view (`SPECTATOR_VIEW_ID`)
    for public move labels.
  - `seat-holders.ts` – who holds each seat: the person who sat down there
    keeps it for the life of the game, through reloads, lost connections and
    restarts. Online a member is known by account, and the `seatings` table
    keeps their seats. There is no expiry and no host.
  - `open-tables.ts` – tables with people that still have a free seat,
    which the family sees on Home (online, the `lobby:openTables` query,
    which Convex re-sends whenever the list changes). A table with
    people deals by itself once its last seat is filled: when the second
    or later person sits down, or when someone presses Fill empty seats with
    bots (`game:fill-with-bots`). A game against bots is dealt by its
    player. `game:start` with `seatId` seats the creator at once; with
    `bots` it seats them (in the first seat unless `seatId` says otherwise)
    and gives every other seat to a bot.
  - `seating.ts` – who controls each seat: taking, leaving, giving up and
    disconnecting from seats, handing seats to bots, and
    signing out. It keeps seat holders, Presence and the bot flag consistent,
    queues runtime changes through `runSeatControlChange`, and returns
    outcomes for the Table host to send. A bot handed a held seat stands in
    for its holder, who keeps the seat and gets it back by joining
    (`returnToHolder`); anyone at the table may ask for one from the menu
    (`game:set-seat-ai`) for a player who is away.
  - `away-turns.ts` – a turn that waits for a person who is away for a
    minute (`AWAY_TURN_MS`) goes to a stand-in bot, so the others play on;
    a table keeps one seat for a person, and that seat waits.
  - `tables.ts` – persistence metadata, creating and hydrating games, the
    members-only game summaries, and the per-game cleanup that runs on
    `onGameClosed` whenever a game leaves memory (closed, trimmed, or failed
    to hydrate). At the active-game limit (`MAX_ACTIVE_GAMES`) a new or
    restored game first closes the game nobody is at that has been left
    alone longest (`makeRoomForGame`); its save keeps it, so an abandoned or
    stuck game never blocks new ones.
  - `table-actions.ts` – who may act in a game beyond seating: the intent
    authorizer (a player for their own seat) and restarting (anyone
    seated). A restart notifies viewers through the notifier's `gameRestarted`, the
    same way for every caller.
  - `kept-games.ts` – Kept games: writes every change of every game in
    memory to a store, one write per game at a time, and restores a stored
    record by replaying it (`saved-games.ts`). It owns ADR 0006's policy for
    every store: a record this version can't read is left alone, one that
    replays only in part is copied aside before anything shorter is written,
    and nothing is written while a replay runs. The stores are adapters:
    IndexedDB on the device (`frontend/src/worker/saveStore.ts`), memory in
    tests. Online, Convex stores each game's moves instead and replays them
    after a deploy (see "Online backend (Convex)").
  - `table-rules.ts` – the table's decisions apart from who is connected:
    creating a game under the Table host's id, who may act for a seat
    (`authorizeSeatIntent`), who may sit in a seat, when a seat may go to a
    bot or back to people, and the seat picture (`seatStatusOf`). Seating
    and Table actions call them after checking that the requester is at the
    table.
  - `table-host.ts` – the Table host: what every table command
    (`game:start`, `game:join`, `game:intent`, …) and request
    (`game:get-log`, `games:list`, `game:definition`) does, for any
    transport. It parses each message, runs Seating, Table actions and the
    Intent pipeline, and sends the outcome through a `TableTransport` port
    (one connection, a game's room, everyone). It installs the session
    notifier. Its adapter is the worker on the device (online play does not
    go through it). The messages' names are declared once in `shared/schemas.ts`
    (`TABLE_COMMANDS`, `TABLE_REQUESTS`, `TABLE_EVENTS`); the host's
    handlers, the Convex connection and the client's `ServerCommands` and event
    table are typed against them, so a message one side misses fails the
    type check.

### Rule modules (per game)

- One TypeScript file per game: `backend/src/rules/impl/<rulesId>.ts`.
- Export a `GameRuleModule`:

  ```ts
  interface GameRuleModule {
    validate(state: ValidationState, intent: ClientIntent): ValidationResult;
  }
  ```

- This is the **canonical ruleset** for that game.
- The rule module:
  - Sees a **pre-move** snapshot (`ValidationState`).
  - Decides whether the move is valid.
  - Emits **engine events** to mutate the game (including the actual card moves).

### Online backend (Convex)

Online play runs on one Convex deployment (Europe, Ireland) that holds the
data, runs the functions in `convex/` and serves the built web app. There is
no long-lived server process. Deploying and settings are in
[docs/deploy.md](docs/deploy.md); the decision is
[ADR 0010](docs/adr/0010-convex-is-the-online-backend.md). The engine imports
nothing from Convex: `convex/` imports `backend/src` and `shared/`, never the
other way (`scripts/eslint-boundaries.js`), and `npm run check:agnostic` scans
`convex/` too.

- **A move** is the mutation `games:submitIntent`. It checks the caller is
  a family member who may act for the seat (`authorizeSeatIntent`), loads the
  game's one hot document (`convex/lib/table.ts`), runs the same intent
  step as everywhere else, and writes the result back in one patch
  (`saveTable`): new state, the tail of the event log, the last few change
  batches and the move itself in the `moves` table. Moves on one game
  conflict on its document, so Convex serializes them.
- **The view** is the reactive query `games:view`. It returns one viewer's
  snapshot (`TableSnapshot` in `shared/online-table.ts`: view, seats, the
  recent changes the client animates, the table's message) built by
  `projectChange`, so hidden cards never leave the backend. Convex re-sends
  it when the game or the seats' presence changes.
- **Bots** play from the scheduler. A change that leaves the turn with a bot
  schedules `bots:play` for 300 ms later, for that revision of the game; any
  later change makes the call stale and it does nothing. The bot is the one in
  section 7.
- **Presence** is client heartbeats. An open app sends
  `presence:heartbeat` every 30 s (`PRESENCE_HEARTBEAT_MS`) with its own session
  id and the game it shows, and each session has one scheduled
  `presence:expire` that follows its deadline. An app that missed two and a
  half beats (75 s) is gone; one that closes cleanly sends `presence:disconnect`.
  When a person's last app leaves a game, their seat is away, and a turn that
  waits for them goes to a stand-in bot after `AWAY_TURN_MS` (`turns:awayCheck`);
  the seat stays theirs and joining takes it back. A heartbeat writes only
  `sessions`, which views never read, so it reruns no view and does not
  conflict with moves; `here` changes only when someone comes or goes.
- **Lists on Home** (`lobby:openTables`, `lobby:myGames`) read the small
  `tables` and `seatings` summaries, written only when they change, never the
  hot documents.
- **History** is the `moves` table. `history:log` and `history:exportSave` work
  out the game log and the minimal save (ADR 0006) from it on request. After
  a deploy, `maintenance:rebuildUnfinished` replays every unfinished game
  with the current rules; a game the rules would cut is copied to `keptGames`
  first. A daily cron clears open tables nobody dealt at for a week.
- **Sign-in** is Convex Auth with a 6-digit email code (valid 10 minutes),
  sent through Brevo (`convex/lib/mail.ts`). Addresses on `@anycard.test` are
  never emailed; their codes go to the `testInbox` table for tests and
  `check:online`. Sign-in without an address (`Anonymous`) exists only where
  `ANYCARD_ANONYMOUS_SIGNIN=1`, which development and test backends set and
  production never does.
- **The family** gates online play. An account becomes a member (`members`)
  by joining once with the deployment's family code (`FAMILY_CODE`) and a
  name (`family:join`). Every game query and mutation requires a member and
  refuses others with `family-required`; the lists answer empty. Five wrong
  codes in ten minutes stop an account (`too-many-tries`), and more than
  twenty from everyone stop joining for everybody for a minute, doubling up
  to an hour.
  Members see each other and whether they are online (`family:people`).
  There are no per-connection rate limits: Convex's own function limits and
  the member gate are all there is.
- **Static hosting** (`@convex-dev/static-hosting`, registered last in
  `convex/http.ts`) serves `frontend/dist` and
  `/.well-known/assetlinks.json` at `https://<name>.convex.site`.

Offline play needs none of this. Rules still use game seat IDs (`north`,
`south`, etc.); identity is used only for seat holders and player-facing
labels.

Privacy baseline:

- persisted online: the account (Convex Auth keeps its email address), the
  family name, which seat a member holds in each online game, and the games'
  moves. Brevo receives the address to send the code.
- local storage/session: rejoin hints and the Convex Auth session token
- shown to other players: the name chosen when joining the family, never the
  account's e-mail

#### Supabase removed

The previous online backend used Supabase for accounts and saves. Its code
(the identity and persistence modules, `backend/src/config.ts`, the
`supabase/` migrations and the Supabase packages) is deleted; git history
holds the migrations. The old Supabase project stays untouched online until
the owner shuts it down.

---

## 1. Stateless rule contract (pre-move model)

Rules are pure functions from a pre-move snapshot and an intent to a
`ValidationResult`:

```ts
interface GameRuleModule {
  validate(state: ValidationState, intent: ClientIntent): ValidationResult;
}
```

### 1.1 Inputs

#### `state: ValidationState` – pre-move snapshot

Represents the game **before** the new move is applied:

- No card has moved yet for this intent.
- Built from:
  - `GameState` projected from the event log so far.
  - The full `GameEvent[]` for context.
  - The current `ClientIntent` (used to decide what to reveal).

Consequences:

- If a card is being moved from `fromPileId` to `toPileId`:
  - it is still present in `state.piles[fromPileId]`,
  - it is **not yet** present in `state.piles[toPileId]`.

#### `intent: ClientIntent` – what the player wants to do

Examples:

```ts
// Single-card move
{
  type: "move",
  gameId,
  playerId,
  fromPileId,
  toPileId,
  cardId,
}

// Multi-card move (e.g., melding 3 Kings at once)
{
  type: "move",
  gameId,
  playerId,
  fromPileId,
  toPileId,
  cardIds: [42, 43, 44],  // Multiple cards moved atomically
}

// Button click
{
  type: "action",
  gameId,
  playerId,
  actionId,
}
```

**Multi-card move intents:**

- A `MoveIntent` must have **exactly one** of `cardId` or `cardIds` (XOR constraint).
- When `cardIds` is used, all cards move atomically from `fromPileId` to `toPileId`.
- Validation occurs on the complete group, not individual cards.
- Use cases: melding multiple cards in rummy-style games (Canasta, Gin Rummy), playing sequences, etc.
- The engine validates that all card IDs exist in the source pile, and that none appears twice, before calling the rule module.

### 1.2 Output: `ValidationResult`

```ts
interface ValidationResult {
  valid: boolean;
  reason?: string | null;
  engineEvents: EngineEvent[];
}
```

Rules must obey:

- If the move is **illegal**:
  - `valid` must be `false`,
  - `engineEvents` must be an empty array,
  - `reason` should explain why (short, human-readable).

- If the move is **legal**:
  - `valid` must be `true`,
  - `engineEvents` must fully describe the consequences:

Minimal guardrails are allowed. Even in multi-step turns, rule modules may block clearly illegal starts when a rule requires a prerequisite (e.g., Canasta's initial meld minimum). Keep these checks small and rule-driven: the goal is to prevent obvious misplays and AI blunders without over-automating the full turn.

    - the actual card move(s) (`move-cards`),
    - phase/score/turn changes (`set-rules-state`, `set-current-player`,
      `set-scoreboards`, `set-actions`, `set-winner`).

---

## 2. Life of a move (request → rules → events → view)

End-to-end pipeline for a single drag or button click:

```text
Player
  ↓ (drag card / click button)
Frontend (React)
  ↓
Build ClientIntent
  ↓
Convex mutation: games:submitIntent (convex/games.ts)
  - zod-validate the intent; the caller must be a family member
  ↓
loadTable (convex/lib/table.ts): the game's one hot document
  - read GameState and the log tail                   // PRE-MOVE
  - check the member holds a seat that may act (authorizeSeatIntent)
  - map view card ids to engine card ids
  ↓
Intent step (intent-step.ts), pure: state + log + intent in, no store touched
  - run preValidateIntent (basic checks)              // ENGINE-LEVEL VALIDATIONS
    (a seat not to move may send start-game, or an action its own legal
     intents offer, such as calling its last card; nothing else)
  - build ValidationState from the full GameEvent[]
  - call plugin.ruleModule.validate(ValidationState, intent)
  - parse and attribute each engine event; one that fails checkEventFits
    refuses the whole move (an engine failure, nothing is committed)
  - fold each into the working state via applyEvent
  ↓
Rejection, or applied events with the state after each
  ↓
The mutation commits the result (`saveTable` in `convex/lib/table.ts`)
  - if invalid: the mutation returns the rejection, nothing is written; the
    client shows it as validation feedback
  - if valid:
      • append the whole batch to the game's moves and the event log tail
      • turn-deadlock self-check (records a fatal-error if the seat to move,
        or with nobody to move every seat, has no legal intent: a bot seat
        by its bot list alone, a person's by the bot list or the view; or if
        the rules throw while listing them)
      • schedule the next bot turn, or the check on an away person
  ↓
Derive GameView (games:view, a reactive query, per viewer)
  - enforce visibility
  - combine with layout-landscape.json (or layout-portrait.json in portrait)
  - (GameState has NO layout info; layout files are the sole source of truth)
  ↓
Convex pushes the new snapshot to every viewer over their WebSocket
  ↓
Frontend re-renders everything (piles, scoreboards, actions)
```

Key point: **No automatic events happen before rules run.** Rules are responsible
for _all_ consequences of a valid move.

The integration runners (`test/integration/runner/`) call the same intent step,
so a scenario passes only if the live engine would accept every intent and
apply every event it emits.

On the device the worker runs the same intent step behind the Table host
and the Intent pipeline (`backend/src/session/`), a per-game queue that also
runs resets, fatal errors and seat control changes (`runSeatControlChange`: a
person or a bot). Seat control is not an event, but rules and authorizers
read it, so a change waits for in-flight intents and runs the same deadlock
self-check. Online, Convex serializes writes to a game's document instead, and
resets, take-backs and seat changes are mutations that end in the same
`saveTable`. Broadcasting state is pure delivery and never writes to the
log.

### 2.1 Engine-level pre-validations

Before the rule module's `validate()` function is called, the engine performs several basic checks in `preValidateIntent()` (see `backend/src/intent-step.ts`). Human and AI intents, and every integration scenario, get exactly the same checks:

**For all intents:**

- ✅ Game is not already finished (`isOver`: the game has an outcome, which a tie is too)
- ✅ It is the acting seat's turn when a current player is set (`start-game` is exempt)

**For `move` intents specifically:**

- ✅ Exactly one of `cardId` or `cardIds` is present (XOR validation)
- ✅ If `cardIds` is used, the array is non-empty
- ✅ The source pile (`fromPileId`) exists in the game state
- ✅ Every card ID in the intent actually exists in the source pile
- ✅ The move is not a no-op (source and destination piles are different)

**What this means:**

Rule modules can safely assume these conditions hold. Using non-null assertions (`!`) is appropriate:

```typescript
// Safe - engine guarantees cardId is defined
const cardId = intent.cardId!;

// Safe - engine guarantees card exists in source pile
const card = fromPile.cards!.find((c) => c.id === cardId)!;
```

**Philosophy:**

While the engine provides these guarantees, rule modules are still free to add defensive checks if it improves code clarity. The key insight is that these specific validations are **not required**—the engine has already verified them.

**What rule modules MUST still validate:**

- Game-specific turn logic (is it this player's turn?)
- Phase transitions (is this action allowed now?)
- Move legality within game rules (valid melds, captures, plays, etc.)
- Pile ownership and access permissions
- Card combinations and sequences

---

## 3. ValidationState: what rules can see

Rules receive a `ValidationState` instead of the raw `GameState`.

Conceptually:

```ts
export interface ValidationState {
  gameId: string;
  rulesId: string;
  currentPlayer: string | null;
  winner: string | null; // what the table names; ask `isOver`/`outcomeOf`, not this, whether the game ended
  outcome: GameOutcome | null;

  piles: Record<string, ValidationPileSummary>;
  rulesState: unknown;

  moveIndex: number; // index of this move in the game
  recentEvents: SimplifiedEvent[];
}
```

### 3.1 Piles

`piles[pileId]` is a **summary**:

- `id`
- `ownerId`
- `size`
- `topCard` – visible top card, when appropriate
- `cards` – full descriptors only when:
  - the pile is owned by the acting player (so rules can enumerate their own hidden hand),
  - the pile is public,
  - or it’s a visible “won” pile,
  - or it is directly involved in the current intent,
  - or the engine exposes it explicitly for this game.

Hidden information is preserved:

- You do not get every card in every hand by default.
- Card ids remain observable even for hidden piles; rank/suit may be stripped.

### 3.2 `rulesState`: long-term memory

`rulesState` is owned by the rule module. Use it for:

- phases: `"deal" | "bidding" | "play" | "scoring" | ...`
- scores
- trick/battle state
- broadcasting flags (`hasDealt`, `round`, etc.)
- per-game data structures (melds, contracts, etc.)

Rules treat `rulesState` as immutable input and update it via:

```ts
engineEvents.push({
  type: "set-rules-state",
  rulesState: nextRulesState,
});
```

Anything not written into `rulesState` does not persist to the next move.

### 3.3 `recentEvents`: temporal context

`recentEvents` is a small window into the event log:

- Last N events, simplified.
- Typical fields: `index`, `type`, `playerId`, pile ids, card ids.

Use it for temporal logic:

- “Double only directly after a bid.”
- “Claim only if your last move was X.”

Do not treat it as primary state.

Rules see no more of the log than `moveIndex` (the event count) and
`recentEvents`. Play therefore needs only the count and the end of the log, so
engine calls take either the whole log or a window on it
(`backend/src/event-log.ts`). The window keeps the recent events and the
current turn, which bots read to avoid undoing their own moves. A full log is
needed only to show the game log; a host that keeps only a window rebuilds the
log by replaying the moves.

---

## 4. Engine events: the only way to change state

Rule modules never mutate state directly; they emit **engine events**.

Common types:

| Event type            | Purpose                                                                                         |
| --------------------- | ----------------------------------------------------------------------------------------------- |
| `move-cards`          | Move card ids between piles                                                                     |
| `set-current-player`  | Change whose turn it is                                                                         |
| `set-winner`          | Finish the game: names the result (`winner`) and, from now on, its `outcome` (won, lost or tie) |
| `set-rules-state`     | Replace the `rulesState` object                                                                 |
| `set-scoreboards`     | Replace scoreboards array                                                                       |
| `set-actions`         | Replace action grid                                                                             |
| `set-pile-visibility` | Change a pile’s visibility                                                                      |
| `announce`            | Broadcast a transient UI announcement                                                           |
| `fatal-error`         | Catastrophic failure (engine/AI/rules)                                                          |

Event envelope metadata (written by the engine when persisting events):

- `playerId`: seat that initiated the accepted intent batch (legacy-compatible field).
- `initiatedByPlayerId`: explicit initiator seat for this event.
- `initiatedByIntentType`: source intent type (`"move"` or `"action"`).
- `executorRole`: `"player"` when the event is the direct executed move intent,
  `"system"` for automatic consequences emitted by rules (deals, follow-up
  draws, score updates, etc.).

### 4.1 Pile order and `move-cards` semantics

Piles are ordered stacks. The canonical ordering is `pile.cardIds`.

- `move-cards.cardIds` is treated as a **set of ids** to move.
- When applying a move:
  1. `moving = fromPile.cardIds.filter(id => cardIds.includes(id))`
  2. Remove `moving` from `fromPile.cardIds` in-place.
  3. Append `moving` to `toPile.cardIds`.

This mirrors real-world stacking and keeps order consistent.

---

## 5. The UI trinity: rulesState, actions, scoreboards

The rules control three main levers for the UI:

1. `rulesState` – phases, scores, any game model.
2. `actions` – a grid of buttons the current player can click.
3. `scoreboards` – tables rendered in dedicated scoreboard zones.

The frontend:

- Renders actions as buttons in the bar under the table; a bidding keypad (`keypad: true`) may also be docked in a `widget: "actions"` zone.
- Renders scoreboards as tables in the `widget: "scoreboards"` zone(s).
- Sends `ClientIntent { type: "action", actionId }` when a button is clicked.
- Does not understand game semantics.

Each seat's pod shows the seat's name and its cards in hand. A rule module may
add one short note per seat after the card count with the optional view hook
`deriveSeatStatusForView(state, viewerId)`, returning `{ [seatId]: text }`
(e.g. `"2 tricks"`, `"34 points"`). The view projection puts the text on
`GameView.seats[].status`; the frontend shows it as given. Helpers in
`backend/src/rules/util/seat-status.ts` word counts and leave out zeros. The
same privacy rule as scoreboards applies.

A seat's part in the current deal, such as Bridge's dummy, is one word after
its name, from the optional hook `deriveSeatRoleForView(state, viewerId)`,
also returning `{ [seatId]: word }`. The projection puts it on
`GameView.seats[].role`; the pod shows "East · dummy", and so does the
caption over a side seat's cards on a phone.

When a player controls another seat's cards, the optional public hook
`deriveTurnSeatForView(state)` identifies the seat whose cards are being
played. The projection puts it in `GameView.currentSeatId` for every viewer;
`currentPlayer` remains the player authorized to act. The turn indicator and
other players' status line use the playing seat. Without the hook, the seat
is the current player.

A game whose players change places during a match (Skruuvi, between its
sets of 8 deals) gives the seats' clockwise order round the table with the
optional public hook `deriveSeatOrderForView(state)`. The projection puts it
in `GameView.seatOrder` when it names exactly the game's seats. Nothing about
a seat changes: its id, its hands (still seen only by the seat's player),
its scores and who sits in it (**Seating**) stay as they were; only where the
table draws it moves. The frontend swaps the seats' piles between the
layout's seat zones (`frontend/src/table/reseatLayout.ts`) before turning the
layout for the viewer, so the viewer stays at the bottom and the others take
their new places. The first seat in the order keeps its zone; the rest
follow clockwise. The presenter applies the order before the first card
moves so each card lands at the player's seat. The phone table uses that
order too. Without the hook the layout file's places stand. The rule module
plays turns in the same order and announces the change itself
([ADR 0008](docs/adr/0008-games-move-players-by-seat-order.md)).

During an auction the optional hook `deriveSeatCallsForView(state,
viewerId)` gives each seat's calls so far (`GameView.seats[].calls`, "1♠",
"Pass"); the pod shows the last few as small bidding cards, the newest
brightest, so what each seat said stays in view. Bridge and Skruuvi use it.

The turn line words the viewer's turn from their legal moves ("take a card
from the stock"). For a step those cannot explain, the optional hook
`deriveTurnPromptForView(state, viewerId)` gives the words after "Your
turn: " ("remember your two face-up cards, then press Ready"); the
projection puts them on `GameView.prompt` for the seat whose turn it is.

A move that scores in parts (Cribbage's show: each hand, then the crib)
announces each part with `announceKind: "score"` and an anchor at its
cards. Two or more such announcements in one move become a count: the
table shows one part at a time above its cards, playing on by itself, and
the bar's buttons go back, watch or pause, go on, and skip to the end
("The count · 2 of 3"). Between rounds the scores do not open by
themselves: the bar offers them with "Scores" beside "Next round". They
open on their own only when the game is won, after any count.

A step everyone must see before the game goes on is a Ready step: the game
stops, the seat whose turn it is has one quiet "Ready" action (`ready`), and
each seat in turn presses it (bot seats play it as their only legal move);
the last press moves the game on. It is what a player at a real table says
before play goes on, and it is how the table gets to notice what has just
happened (an auction's contract, the hands before Cribbage's show) instead of watching it fly
past as a pop-up. Golf's peek and Shithead's setup are Ready steps too. The
rule module keeps who is ready in its own `rulesState` (`Record<seat, boolean>`),
does what is its own (checks, hiding cards, the next phase), and words what
to look at with `deriveTurnPromptForView`. `backend/src/rules/util/ready.ts`
has the shared parts: the action id and button, who is next, and `readyInBar`,
which puts the button under a table that stays open, such as the bidding
table, with its cells disabled. Bridge's `contract` phase follows the auction
this way (the calls stay on the seats, the prompt names the contract).

Use Ready sparingly: only where play would otherwise run on past something
the table must see or do. The end of a hand or round is usually not such a
place: the "Next round" step already waits for the player, shows the scores and
starts the next deal, so a Ready step before it only asks twice. Kasino is the
exception: its last cards are swept to the last capturer and the hand is
scored in one move, so its `review` phase stops on "hand N ended, press Ready
to go on" before "Next round". The prompt names the game's own step, as
Bridge's "Press Ready to start the play" does.

Another player's action shows as a bubble at their seat with its button's
label. A button marked `quiet` shows none: a step that tells the others
nothing, such as Golf's Ready.

Guideline:

> Whenever `rulesState` or `currentPlayer` changes, recompute `actions` and
> `scoreboards` and emit `set-actions` + `set-scoreboards`.

**⚠️ Lifecycle Warning**: Never include the `"start-game"` action in the `actions` grid returned by `deriveActions`. The frontend uses a dedicated `StartGameOverlay` component that appears automatically when `rulesState.hasDealt` is false. Adding it to the grid will result in duplicate buttons or empty placeholders.

- Do **not** seed action buttons in the initial state JSON; keep `rows/cols/cells` empty and
  let the rule module emit `set-actions` (e.g. immediately after `start-game`/dealing).

---

## 6. Game configuration and per-game files

Each game is wired up using a set of configuration and rule files. For
step-by-step instructions, see `ADDING_NEW_GAME.md`. This section explains
what each file _means_.

The loaders (`game-config.ts`, `game-meta.ts`, `game-definitions.ts`) are
platform-free: they read these files through a game data source
(`game-data.ts`). The server, tests and tools import `game-data-fs.ts`, which
reads `rules/` from disk; the offline worker supplies the files bundled.

### 6.1 Initial state: `rules/<rulesId>/<rulesId>.initial-state.json`

Defines:

- players and piles (ids, owners, visibility),
- initial `rulesState` for that game,
- initial `actions` and `scoreboards` (actions should be empty; derive the grid in rules code).

Deck/hand model:

- Deck piles:
  - contain the starting cards,
  - often have `"visibility": "hidden"` and `"shuffle": true`.

- Hand piles per player:
  - start empty,
  - usually `"visibility": "owner"`.

Constraints:

- Every card id appears in exactly one pile.
- The union of pile card ids matches the `cards` object.
- Piles marked `"shuffle": true` are randomized by `applyShuffleToState` using
  the game seed. The shuffle requires a seed; the server picks one when a new
  game has none.

#### Pile roles

Each pile may say what it is at a real table, so a client can arrange any game
on a small screen by role instead of by the grid layout:

| `role`    | The pile                                                                                                   |
| --------- | ---------------------------------------------------------------------------------------------------------- |
| `hand`    | a player's hand                                                                                            |
| `stock`   | the stock players draw from                                                                                |
| `discard` | the discard pile                                                                                           |
| `play`    | cards in play in the middle: the cards just played, the cards on the table, a card turned up for the round |
| `laid`    | cards a seat or team has laid down face up                                                                 |
| `tableau` | a seat's own face-up or face-down cards in front of them                                                   |
| `won`     | cards a seat or team has won                                                                               |
| `aside`   | cards out of play for now: a burned pile, a crib                                                           |

A pile without a `role` gets the usual one (`backend/src/pile-role.ts`): an
owned pile only its owner sees is a `hand`, other owned piles are `laid` when
public and a `tableau` when hidden; an unowned pile is `play` when public and
the `stock` when hidden. Name the role only where that default is wrong.

A pile no single seat owns but a team shares (team melds, a team's won cards)
keeps `ownerId: null` and lists the team's seats in `team`, for example
`"team": ["N", "S"]`. Every pile view carries its `role` and `team`. A game
whose partners keep separate piles (each seat its own won tricks, so a trick
goes to the seat that won it) lists its partnerships in the initial state's
`teams`, for example `"teams": [["N", "S"], ["E", "W"]]`.

#### Hidden piles and draw decks

Hidden information policy:

- Clients see `CardView.id` (opaque, per viewer), not engine card ids.
- Ranks/suits are stripped when not visible.
- This is not a cryptographic boundary; a malicious client can still track
  their own `CardView.id` values over time.

#### Per-card visuals (rotation)

Rules may optionally attach view-only visual hints to specific cards.

- `GameState.cardVisuals` is an optional mapping of `cardId -> { rotationDeg?: number }`.
- The backend includes this in `CardView` as `rotationDeg`, and the frontend rotates the
  rendered card by that many degrees.
- This does not affect gameplay logic (it is purely visual).

Rule modules can update the mapping with the engine event:

- `set-card-visuals` `{ visuals: Record<number, { rotationDeg?: number }> }`

Like `set-actions`, this replaces the full mapping when applied.

Rule modules can also override how piles are presented with
`set-pile-properties` `{ properties: Record<pileId, { layout?, label?, caption?, isHand?, allowReorder?, unused? }> }`,
which likewise replaces the full mapping. `caption` is a short note the view
carries as `PileView.caption` and the table shows under the pile's cards, for
example which seats played the cards in a trick, in order; it is public, so
it must not reveal hidden information. It is not the pile's name: prompts and
empty places keep using the label. `unused` marks a pile the deal leaves
empty, as Joker's stock and trump in a hand that deals out the whole deck;
the view carries it as `PileView.unused`, and while the pile has no cards and
no move goes to it the table keeps no empty place for it
(`table/emptyPlaces.ts`). The rules clear it when the pile is used again.

A pile's `label` in the view is present only when the rules set one this
way; the view never fills it with the pile id. The frontend names a pile in
one place, `table/pileName.ts`, for the table, the turn prompt and the menu:
the rules' label, then the layout's `pileStyles.<id>.label`, then a name from
the pile's role and owner ("the stock", "the discard pile", "the table",
"Anna's hand", "your team's cards"). No player reads a pile id;
`test/turn-prompt-games.test.ts` plays every game and checks its prompts.

Preferred intent pattern:

- **Prefer card moves** whenever a player’s intent can be expressed by moving cards between piles.
- **Use actions** only when a required choice cannot be represented as a card move
  (e.g., naming a suit, bidding, declaring, or any non-card verbal choice).

Typical drawing pattern (when drawing is representable as a move):

- Use a `move` intent from `"deck"` to `"<player>-hand"` for the top card.
- Let the rule module:
  - verify the move targets the deck’s top card,
  - emit the `move-cards` event (and any automatic extra draws for penalties).
- If drawing requires a non-card choice that cannot be expressed as a move, an `action` is acceptable.

Avoid requiring clients to specify `cardId` for hidden piles.

#### Start-game / dealing

Games that need an initial deal:

- Track a boolean flag (e.g. `hasDealt`) in `rulesState`.
- React to a `"start-game"` action by:
  - emitting dealing `move-cards` events,
  - setting `hasDealt: true` and advancing phase,
  - setting `currentPlayer`, `actions`, `scoreboards`.

The engine never auto-deals; the rules must do it.

**Important:** The Start Game overlay sends exactly one action: `"start-game"`.
Do **not** require a second `"deal"` action immediately after. If you expose a
manual "Deal" action between hands, still treat `"start-game"` as the actual
deal whenever `hasDealt` is false.

The `"start-game"` action is reserved for human seats. The AI system never
sends it, and the backend rejects `"start-game"` from AI seats.

For multi-hand games, rules can end a hand by setting `hasDealt: false` and
waiting for the next `"start-game"` action. You may leave revealed cards on the
table while `hasDealt` is false, then gather/shuffle/deal when `"start-game"`
arrives.

**Deferred round reset contract (important):**

- At hand/round end, do **not** perform a full gather/reset just to transition to
  the overlay state. Set round-end `rulesState` (`hasDealt: false`, scores,
  summary/result, next dealer/deal markers) and keep the table reviewable.
- Perform full round reset on `"start-game"`:
  - `gatherAllCards(...)`,
  - reset hand visibilities to `"owner"`,
  - clear per-hand/per-round rule fields,
  - deterministic shuffle + deal,
  - set `hasDealt: true`.
- Exception: some games may move trick/capture cards into `deck` during normal
  in-round play. That is fine. The key rule is: do not collapse multiple piles
  into a new round state before the `"start-game"` transition.

#### Frontend dealing overlay + animation sequencing (delicate)

The frontend uses a **Start Game / Next Round overlay** to pace dealing and
make the transition readable for players:

- When `rulesState.hasDealt === false`, the overlay appears (this includes
  initial game reset as well as end-of-round).
- Clicking the overlay sends **exactly one** `"start-game"` action.
- While the dealing `move-cards` events are animating, the overlay **stays
  open** and the button switches to a “Dealing… tap to skip animations” state.
  The button acts as a **skip** (not a second start), collapsing queued
  animations to the final view.
- Once the dealing animation sequence finishes (all `lastViewEvents` applied),
  the overlay closes and normal gameplay resumes.

This flow is intentionally conservative: it slows the player just long enough
to see the end-of-round state, and then guarantees they can see the new deal
before taking their next action. Avoid shortcuts that remove the dealing
animation entirely; it is one of the main cues that a new round has begun.

#### View Transition overlays (top-layer constraint)

View Transitions render their pseudo-elements in the browser **top layer**.
Dialogs shown via `showModal()` also live in the top layer. Because of this:

- If a dialog is **named for View Transitions**, it becomes a **snapshot** and
  is no longer a live, clickable UI.
- If a dialog is **not named**, the transition tree still renders **above** it,
  so animated cards can visually cover the dialog.

There is no reliable way to keep a live dialog on top of View Transitions
today. Our solution is pragmatic:

- **Disable View Transitions** when other dialogs are open (menu, rules/info,
  game log, etc.) to keep those UIs fully interactive.
- **Keep View Transitions for dealing**, but **auto-minimize the overlay** once
  dealing begins. The minimized state pins only the “Skip animations” control
  to the **bottom safe zone**, where card animations do not pass.

This preserves the core dealing animation while keeping the one critical
control reliably clickable.

#### Card move animations, reveal timing, and flip pause

Card moves are animated by **replaying `lastViewEvents` on top of the previous
view** using View Transitions. The behavior is subtle but important:

- For a `move-cards` event, cards **travel while keeping their pre-move face**
  (face-down stays face-down; face-up stays face-up).
- After the move settles, the frontend applies **reveal updates** using
  `event.cardViews` (preferred) or the authoritative final view as a fallback.
- If a reveal changes `faceDown`, a flip animation plays, and the frontend
  **pauses for one flip duration** (`--card-flip-duration`, default `320ms`)
  before proceeding to subsequent move events.
- That flip pause applies whenever animations are enabled, even when multiple
  `move-cards` events occur in the same payload (e.g., play to trick → immediate
  sweep to a won pile). This ensures the human eye can actually see the reveal.
- If animations are skipped (user taps “skip” during dealing or the duration is
  forced to `0`), the frontend applies the final view immediately.

**Pitfall:** Duplicate card ids in the DOM (the same card appearing in two piles
at once) break View Transitions and cause fallback fades. The client defensively
dedupes during animation, but rule modules should treat `move-cards.cardIds` as a
set and avoid emitting duplicate cards in piles.

#### Frontend view presenter

The pacing and animation flow above lives in one plain TypeScript module,
`frontend/src/presenter/viewPresenter.ts`. It has no React or DOM imports; the
clock, the transition runner (`document.startViewTransition` in the browser),
sounds and the `--transition-duration` CSS variable are injected through
`frontend/src/presenter/ports.ts`.

Card sounds follow visible motion. A lift or sweep starts with the flight,
and the contact plays when the card lands. A drag sounds at the drop and
stays silent on confirmation. Skipping and resetting stop active effects.
Result cues wait for any score count to finish. The presenter uses only
the viewer's data and passes cue names to the audio player.

`App.tsx` applies separate Sounds and Music preferences on Home and at the
table. Music starts off. Players can turn it on at the welcome screen or
in Settings and adjust its volume in Settings. After interaction the audio
player decodes the [table sounds](frontend/src/audio/README.md) for Web Audio
and streams the bundled score through a looping audio element if enabled.
Leaving the page stops the effects and pauses the music. Returning resumes
the score in place. Skipping a deal stops only the effects.

The presenter owns the payload queue, the frame and the highlights, and
composes smaller modules beside it, each with its own state and timers and
reporting changes through `onChange`:

- `announcementQueue.ts` – announcements, one at a time.
- `floating.ts` – action bubbles and the list of floating decorations.
- `scoreCount.ts` – a score given in parts, shown as a count.
- `startGameProgress.ts` – a requested start, a deal animating, and a start
  sent after a restart; it derives the start overlay.
- `skipWait.ts` – the skip: waits and transitions it cuts short.

- **Inputs:** authoritative state payloads (`receive`), local intents
  (`applyOptimisticMove`, `applyOptimisticReorder`, `rollback` on
  `invalid-move`, `requestSkip`, `markStartGamePending`, `startAfterRestart`,
  `highlightWidget`) and `reset` when the shown game is cleared.
- **Output:** a frame with the view to render, the card ids and header cards
  taking part in the current transition, the fatal error, action, scoreboard
  and widget highlights, the start overlay (`first`, `next` or `hidden`, and
  whether a deal is pending or animating), and floating decorations (action
  bubbles and `announce` events).
- Starting a deal: a start request keeps the overlay busy until the
  `start-game` payload arrives or a timeout passes, and the overlay stays up
  until that deal finishes animating. `startAfterRestart` sends `start-game`
  shortly after a restart so the server has applied the restart first.
- The presenter processes one payload at a time. Dealt cards travel faster
  than played cards. Other moves keep one steady pace (`cardTravelMs`),
  however many payloads are waiting. Cards that land and are taken away by
  the same payload's next move (a trick swept to its winner, a capture to
  its pile, a burned pile) rest for `SHOWN_BEFORE_TAKEN_MS` first, so the
  completed table is seen. The rule reads only the events, never a game.
  When a later deal starts, the consecutive moves that take cards on the
  table back to a stock fly as one transition (`GATHER_MS`), each card
  leaving a little apart on its own tilt and arc (`utils/viewTransition.ts`).
  After the last flight and flip, the presenter shows the final view
  immediately. Skip finishes the current payload and keeps only the newest
  queued payload.
- A drag is shown optimistically. When the server's `move-cards` confirms it,
  replay starts from the dragged position, so the card does not snap back.
  `invalid-move` restores the last authoritative view.
- Only the newest state offers `legalIntents`, from the moment its last move
  starts travelling. The turn check uses that state's `currentPlayer` so
  the player can act before the card lands. A frame shown while older payloads
  are queued or animating, or while an optimistic move waits
  for the server, carries none, so a card can't be picked from a frame older
  than the server's state; such a click is ignored.
- `reset` starts a new generation: queued payloads are dropped and a payload
  still animating stops rendering.
- Announcements show one at a time. A newer announcement for the same anchor
  replaces the queued one, or the visible one once it has shown for
  `ANNOUNCEMENT_MIN_VISIBLE_MS`. Announcements arriving within a short
  burst stay on screen longer.

The order in which states are shown (one at a time, oldest first; a reset starts a new generation that outdates a state still showing; a skip keeps only the newest) is `presenter/payloadQueue.ts`, which knows nothing of what showing means; `test/payload-queue.test.ts` covers it.

`frontend/src/hooks/useViewPresenter.ts` adapts the presenter to React and
owns the rules around it. It writes view, transition and highlight fields to
atoms (one `MIRRORS` list; the atoms live in `presenter/presented.ts` and
components read them only through `usePresentedView` and `useCardMotion`) and returns the rest as props (`Presentation`,
including the `dealView` a deal in progress deals from). What the drawn table tells the presenter goes the other way through one
channel, the table link (`presenter/tableLink.ts`): the hook creates it, App
provides it, and `RoleTable` reports which piles it draws off the layout and
keeps out of sight with `useReportTableFacts`; the presenter reads the latest
report in `getContext`. So the presenter's atoms are written only by its owner,
and the table writes only through the link. A menu opening over
travelling cards skips them, and a game change or exit clears the previous
game's start overlay, highlights and floating cues, all inside the hook. It and
Table chrome start View Transitions through one runner,
`frontend/src/utils/viewTransition.ts`. `useGameSocketHandlers` forwards state payloads and rollbacks from
`session/gameEvents.ts` to the presenter. `test/view-presenter.test.ts` drives the presenter
with a fake clock and transition runner; `test/presenter-parts.test.ts` tests
the modules it composes.

### 6.2 Layout: `rules/<rulesId>/<rulesId>.layout*.json`

Defines table layout.

- Grid: `rows` × `cols`, zero-based `row`/`col` per zone.
- Zones:
  - either list `piles`, or
  - specify a `widget` (`"actions"` or `"scoreboards"`).
- Zones may optionally use `subgrid` + `pileGrid` for internal pile placement,
  but this is an advanced feature and should be reserved for genuinely complex
  layouts (for example: 3-player games, Golf hand structure, Shithead hand/up/down
  zones), not routine two-pile or simple hand/table setups. A `pileGrid`
  without `subgrid` leaves the grid table's zone as a plain row and sets only
  the rows of a phone's middle (`table/roleTablePlan.ts`), as Burraco's
  upright stock and pozzetti above its discard.

Actions show in the bar under the table on every screen size: up to four
enabled actions as buttons, more (a bidding keypad) behind one button that
opens the actions panel. The bar's status line points at the buttons ("use the
button") and never repeats their labels. Scoreboards are always available from the menu. Usually, in-table
widgets should be avoided in the layout zones. Exception: an action-heavy
game whose actions are central (a bidding keypad) may dock a `widget:
"actions"` zone on the table when the layout has room. Games without a keypad
get no actions zone: the frontend ignores it. Scoreboards can be placed on the table when space allows
and they are central to gameplay.

If you place `actions` or `scoreboards` widgets in the layout, reserve a
dedicated empty cell for them. Do not overlap widgets with piles in the same
cell, or you will get layout artifacts and hit-testing issues.

Deck placement:

- Hide decks from layout for games where the stock is not visible.
- Show decks explicitly when the physical game does.

Orientation-specific layouts:

- `*.layout-landscape.json` is required and used as the default for all orientations.
- `*.layout-portrait.json` is optional and used only in portrait mode.
- Portrait fallback is `*.layout-landscape.json` if `layout-portrait` is missing.

View-only sorting:

- A pile style may include a `sort` block with a `default` sorter id and an
  `options` array (`bySuitRank` / `byRank` / `bySuit` / `explicit` with
  `{ rank, suit }` entries). Suit/rank strings must match the game’s cards.
- Sorting is applied **client-side only** to visible piles; backend pile order
  remains canonical. If `includeFaceDown` is not set, piles containing
  face-down cards are left in canonical order. Use `applyToLayouts` to limit a
  sorter to specific pile layouts.
- Enforce rules-required order in the rule module with `move-cards`; the sort
  metadata is just a display hint.

Hand layout default:

- Hands should normally be fanned (`layout: "horizontal"` or `"vertical"`) so players can see all
  cards. Use stacked (`"complete"`) layouts only for intentionally hidden piles (e.g., draw decks)
  or games that truly expose only the top card.

### 6.3 Rule modules: `backend/src/rules/impl/<rulesId>.ts`

Contain the game’s logic, including:

- `validate(state, intent)` – main rule function.
- Derived `rulesState`, `actions`, `scoreboards`, `currentPlayer`, `winner`.
- `listLegalIntentsForPlayer` for AI move enumeration (required: AI seats choose only from it).
- `listLegalIntentsForView` for human-facing legal-intent enumeration (optional; defaults to `listLegalIntentsForPlayer` when not provided).

Keep rule modules:

- pure (no hidden state outside arguments),
- game-specific,
- responsible for all move consequences.

### 6.4 Registry: `backend/src/rules/registry.ts`

Global registry of game plugins:

- Maps `rulesId` → `GamePlugin`.
- Used to:
  - list games in the lobby,
  - load the right rule module for each game.

### 6.5 Rules docs: `rules/<rulesId>/<rulesId>.rules.md`

Optional, user-facing rules:

- Shown in the UI in a “Rules” tab.
- Not read by the engine.
- Must be kept in sync manually with the actual TypeScript rules.

### 6.6 Metadata: `rules/<rulesId>/meta.json`

Per-game metadata, loaded by `game-meta.ts` (not by rule modules). The
frontend gets the fields it uses through the `game:definition` request:

- `rulesId` (required)
- `gameName` (required)
- `description` (optional)
- `tagline` (required: one short line for Home's game list, true to the
  description)
- `players` (required; equals the seats in the initial state, and groups
  the game list on Home)
- `category` (optional)
- `supportsActions` (optional; helps the UI show the Actions header button even
  before actions are emitted)

Used by the lobby and game list.

### 6.6.1 Rules fidelity conventions

For game implementations in this repository:

- Prefer one primary authoritative rules source (or a very small set), such as Pagat/Wikipedia, and keep links in `rules/<rulesId>/<rulesId>.rules.md`.
- Implement the basic/standard rule set by default; optional variants should only be added when explicitly requested.
- Keep player counts fixed per game (`meta.json` + rule logic). Variable player-count support is a future enhancement, not the default.

### 6.7 Assets and deck types

The engine assumes:

- standard 52-card decks (or subsets/multiples),
- suits and ranks that map to the existing card assets.

Custom decks (Uno/Tarot with fundamentally different visuals) are not currently
supported by the renderer.

Card assets live under `frontend/public/cards/` with a fixed naming scheme.
Changing the deck model usually implies frontend work.

### 6.8 Rule modules are intentionally isolated

Design choice:

- Each game’s rule module is self-contained.
- Do not share game-specific helpers across modules yet.
- It is acceptable to duplicate small helpers (“find melds”, “trick winner”).

Later, once patterns are stable across multiple games, we can refactor shared
logic deliberately.

---

### 6.9 Text for players and languages

The app is in English, Finnish, Spanish and Italian. The frontend's own text
goes through `t("…")` (`frontend/src/i18n/`): the English text is the key,
and `fi.ts`, `es.ts`, `it.ts` map it to each language. The language is the
device's until the player picks one on the welcome screen or in Settings.

Text from the engine and the rules travels as `Text` (`shared/phrase.ts`):
a plain string is shown as it is (a name, a number, a card such as "Q♦"),
and a `Phrase` (`phrase("Choose {suit}", { suit: suitName("hearts") })`) is
translated on each viewer's device, so one view serves every language. A
param that is itself a phrase is translated too. A player is named with
`seatRef(seatId)` as a param ("{player} takes the trick"), or `seatText(seatId)`
where the text is only the name (a scoreboard's player column), never with
the seat id or the seat's English name as a plain string: each device shows
the seat the way the table names it, the person who holds it, else the
seat's name in the viewer's language (`seatName` in `i18n/gameText.ts`, which
the turn line uses too). Every text field a rule
module fills is `Text`: action labels, scoreboard cells and titles, pile
labels and captions, announcements, rejection reasons, seat notes, roles,
calls and the turn prompt; so are the game log's lines and the engine's own
refusals. `english(text)` renders a text in English for logs and tests.

Keys must be string literals in `phrase(…)`, never templates, and a sentence
is one key with placeholders, never glued from translated parts: other
languages order and inflect words differently. A count gets one key per
form ("{n} point" / "{n} points").

Each game's own text in other languages is in
`rules/<rulesId>/<rulesId>.<lang>.json`: its rule module's phrase keys, its
name, tagline, description and category from `meta.json`, and the word
labels of its layout and initial state, minus keys the app's tables already
translate (engine refusals, `suitName`, `points`/`tricks` from
`rules/util/`). Its rules page is `<rulesId>.rules.<lang>.md`.
`game:definition` carries both; `games:list` carries the catalog's words.
The frontend looks a phrase up in the open game's table, then the app's,
then falls back to the English key (`i18n/gameText.ts`).
`test/i18n.test.ts` and `test/game-i18n.test.ts` fail on a missing, extra
or broken key.

Translations are natural and friendly, and short where space is short
(buttons, pods, the turn line): a phone has little room.

## 7. Bot seats

Move validation is **pure TypeScript**, and so are the bots. A seat handed to
AI is a bot seat: the engine plays it (the Convex backend online, through
`convex/bots.ts`; the device's worker offline), with no configuration and no
external service.

The bot simulates (`chooseBySimulation` in `backend/src/ai/ai-policy.ts`,
search in `backend/src/ai/simulation-bot.ts`). For each candidate it samples
worlds: the cards of every pile its seat can't see are dealt again at random
into those piles, keeping their sizes. It applies the candidate through the
real intent step and plays each world forward for every seat, with random
legal moves or, where the rule module gives one, its
`playoutIntent(state, seat, intents, random)`: a plausible move such as
following a trick with the lowest card that wins (Bridge). The search is
seeded from the game seed, the turn and the seat; its only other input is a
fixed work budget (at most 16 samples and playouts of at most 200 moves,
within 300 moves in all), never the clock, so the same table always gets
the same move.

The 300 moves are shared equally by the candidates (`planSearch`):
playouts go as deep as each candidate's share allows with at least 4
samples, and with many candidates they shrink to nothing, so each candidate
is judged right after it is played. A playout that stops before anyone
wins is scored by the rule module's `evaluateForSeat(state, seat)` (0 to 1,
0.5 when level): what the score will count, as if the deal ended now, so a
single trick, capture or meld moves it. Every game in this repo has one;
without it an unfinished playout is a draw (0.5). A finished playout scores
1 when the seat stands ahead by that evaluation, 0 when behind, since a
game's winner need not be a seat (a Bridge partnership, Shithead's loser);
a game without one reads the outcome: a seat among the winners wins, the one named as loser loses, a tie is a draw (`seatResult`). The bot
plays the candidate with the best average.

Where playouts can't judge a choice at all, such as a Bridge auction whose
worth shows only once 52 cards are played, the rule module's
`botIntent(world, seat, intents)` chooses instead (Bridge bids with a
modest natural system, documented at `botCall` in its module). It is given
a world sampled as above, so it knows only what the seat knows.

A bot never undoes its own move: a move sending a card straight back to the
pile the seat's own move took it from this turn (taking back a card just
laid on a meld) is left out of its choice and of every seat's random
playout moves (`backend/src/ai/undo.ts`). In a long match the playouts
cannot tell such moves apart, and a bot that lays a card down and takes it
back would do so forever. When every legal move undoes one, as after melding
short of an initial-meld minimum, the bot takes cards back into its own piles
(by `ownerId`) until other moves, such as a discard, are open again; only if
no move takes a card back does it choose among them all.

`chooseAiIntent` remains the fallback:

- with no legal intent it reports a fatal AI error,
- with exactly one it plays it, after `AiSupport.announceOnlyMove` decides
  whether the table is told about it,
- otherwise, when simulation can't tell the candidates apart (for example,
  playouts in a long match never finish), it plays the first candidate that
  is not a `pass` action, in the deterministic candidate order (see 10.1).

`runAiTurn` takes the policy as an argument, so tests can script it without
touching the turn machinery. Each bot move takes at least 300 ms, so people
at the table can follow it. A Ready step (section 5) is no special case for a
bot: `ready` is its one legal intent, so it plays it as an only move.

---

## 8. AI players and legal intent enumeration

### 8.1 Seats and views

- Seats may be human or a bot (`seat.bot = true`). One flag, wherever the
  bot runs: the Convex backend online, the device's worker offline.
- AI receives the same `GameView` a human at that seat would see:
  - per-player view,
  - hidden cards remain hidden.
- Bots run where the engine runs: in Convex mutations for online games, in the
  local table's worker offline. A browser tab never runs another seat's bot.

### 8.2 Rules decide what is legal

AI layer is game-agnostic. It depends on rule modules to say what is legal.

Rule modules implement:

```ts
listLegalIntentsForPlayer(state: ValidationState, playerId: string): ClientIntent[]
```

This is mandatory for games shipped in this repo (optional only for local experiments).

Requirements:

- MUST return only intents that `validate(state, intent)` would accept.
- SHOULD encode all phase/turn restrictions.
- SHOULD be deterministic for a given `(state, playerId)`.

### 8.3 Optional AI Support (AiSupport)

`listLegalIntentsForPlayer` enumerates **atomic legal moves**. This is enough
for many games.

A game may also export `aiSupport` with one hook (`backend/src/rules/ai-support.ts`):

- `announceOnlyMove(rulesState, intent)`: when the bot plays its only legal
  intent, the game may return a notice for the table (e.g. a forced
  follow-up move), or null to stay silent. Canasta and Pinnacola use it.

The rule module itself may give the bot three optional hooks
(`backend/src/rules/interface.ts`, section 7): `evaluateForSeat` (how a
seat stands in an unfinished game), `playoutIntent` (a plausible move in a
playout) and `botIntent` (the move in a phase playouts can't judge). Each
reads a world the bot sampled, never the real hidden cards.

The engine builds candidates from `listLegalIntentsForPlayer` and gives them
opaque `c0`, `c1`, ... ids.

### 8.4 Legal intents come from `validate` (candidate + filter)

`validate` is the single source of truth for a game's rules. A rule module
lists legal intents without restating them:

1.  **Generate** every plausible move from the table (for example, any card
    in hand to the centre).
2.  **Filter** each through the module's own `validate(state, candidate)`.
3.  **List** only the candidates it accepts.

Both lists the engine hands out are built this way, so neither can drift from
the rules: the bot's candidates (a refused move would cost a fallback, or a
fatal AI error), and the person's list the table marks playable cards from.
A game whose bot considers fewer moves than a person may make, such as only
whole melds, gives the person's list through `listLegalIntentsForView`;
otherwise a legal card would show as unplayable.

### 8.5 Policy flow

`backend/src/ai/ai-policy.ts` is the AI decision module: for a seat's view and
candidates, it picks one intent. `ai/ai-turn.ts` runs one bot turn (fatal
errors, submitting through the intent pipeline) and `ai/ai-scheduler.ts`
decides when turns run, for the device's table. Online, `convex/bots.ts`
makes the same choice with the same policy and budget, and the scheduler runs
it (section 0, "Online backend (Convex)").

When it's an AI seat's turn:

1. The engine projects the seat's own view and legal intents, as a human in
   the seat would get them (`projectSeat`).
2. It sorts the intents and assigns opaque `cX` ids; `start-game` is never a
   candidate.
3. The policy picks one candidate (section 7).
4. The intent goes through normal validation. If the rules refuse it, or the
   policy threw, the seat's other candidates are tried in candidate order and
   the first one validation accepts is played; only when none is accepted is
   it a fatal AI error. If the table changed while the policy chose (a
   take-back, the seat's person back), the turn ends without a move: the
   choice no longer applies, and the change schedules the next turn.

`listLegalIntentsForPlayer` is required by the `GameRuleModule` interface. AI seats
choose only from it; there is no view-based fallback.

### 8.6 Fatal AI failures

If an AI turn cannot move (no legal intent, no candidate the rules accept, or
an error in the rule module while projecting the seat or listing its moves),
the backend appends a `fatal-error` event with
`source: "ai"` through the intent pipeline's `reportFatalError`, so it is
ordered with other moves, and the frontend shows a full-screen error overlay.
Normal invalid human moves use standard validation errors instead.

A stuck table recovers without losing the match: anyone seated may send
`game:take-back`, which takes back the last move a person made, with the bot
moves after it (`takeBackLastPersonMove` in `session/saved-games.ts`). The
game is rebuilt from its seed by replaying the moves before it
(`rebuildGame` in `session/intent-pipeline.ts`), so the fatal error goes with
them and play goes on from before that move. A `game:reset` would deal again
and lose the match.

---

## 9. Recap: history in `rulesState`

The board alone does not show what happened: which cards were played, who
won which tricks, what was discarded. A game keeps that history as
`rulesState.recap`, an array of one-line entries it updates in `validate()`.
The engine turns each new entry into a line of the game log players see
(`backend/src/game-log.ts`).

- Keep entries short and track meaningful events, not every atomic action.
- Collapse details into summaries at natural boundaries (hand end, round end)
  and bound the array (e.g. the last 50-80 entries).
- `rulesState` reaches every seat, so never put another seat's hidden cards
  in it.

Example (Gin Rummy):

```ts
[
  "Hand 1: P1 Gin. Points: P1=32, P2=0.",
  "Hand 2 started (dealer: P2).",
  "P1: drew from stock, discarded K of hearts.",
  "P2: drew from discard, discarded 3 of clubs.",
];
```

---

## 10. AI Contract and Types

### 10.1 Candidate IDs

A bot chooses from a **finite list of candidates** with opaque ids (`c0`,
`c1`, …) and returns one of them. Candidate ids never encode game data, so
nothing can construct a valid id from the view. Intents are sorted before ids
are assigned, so the same position always gives the same ids.

### 10.2 AI Contract (Seat-Safe)

1. **Seat-hardened views**: the bot knows only what its seat sees.
   The simulation policy reads the engine's table but deals every pile hidden
   from its seat again before using it, so where those cards lie never changes
   its choice (`test/simulation-bot.test.ts` checks this for every game).
   The game's bot hooks (`evaluateForSeat`, `playoutIntent`, `botIntent`)
   see only such sampled worlds.
   `rulesState` reaches every seat already.
2. **One choice**: a policy returns exactly one candidate's intent.
3. **Multi-move AI candidates**: candidates can map to multi-card intents.
4. **Deterministic**: a decision depends on the table, the seed and a fixed
   work budget counted in moves, never on time or machine speed. Bot hooks
   are deterministic too, and use the random source they are given.

#### 10.2.1 Canonical AI Turn Flow

1. **Project the seat**: its view and legal intents (`projectSeat`)
2. **List candidates**: sort the intents and assign `cX` ids
3. **Choose**: the policy returns one candidate's intent
4. **Execute**: the intent goes through normal rule validation; if it is
   refused, the seat's other candidates are tried in candidate order

#### 10.2.2 Multi-Card Move Intents and AI Candidate Constraints

For games requiring multi-card operations (forming groups, sets, builds of minimum size), use multi-card move intents in `listLegalIntentsForPlayer`:

```ts
// Multi-card group (e.g., 3 Kings forming a set)
{
  type: "move",
  gameId,
  playerId,
  fromPileId: "P1-hand",
  toPileId: "P1-target",
  cardIds: [42, 43, 44],  // Array of card IDs
}
```

This reduces AI decision space by presenting complete groups as single choices rather than requiring the AI to plan sequences of individual moves.

#### 10.2.2.1 Human-facing legal intents vs AI candidates

Human players and AI players can use **different** legal-intent lists without changing the core rules:

- **Humans (UI)**: Use `listLegalIntentsForView` to expose UI-friendly, single-card, or reversible rearrangement intents for drag/click workflows.
- **AI**: Keep `listLegalIntentsForPlayer` constrained (multi-card macros, minimum group sizes) so the AI does not get stuck in invalid intermediate states.
- **Validation remains authoritative**: If view intents allow temporary invalid layouts, enforce correctness at commit points (discard/finish/end-turn) or by rejecting invalid moves directly.

Example contrast (illustrative, not prescriptive):

- Some games use multi-card intents for both humans and AI when group creation is straightforward.
- Other games prefer single-card view intents for humans (to reduce surprises during drag/click), while still offering multi-card AI candidates to keep AI decision space small.

**Applies to any game type:**

- Rummy-style games: Melds of 3+ cards (Gin Rummy, Canasta)
- Set collection: Complete sets before scoring
- Building games: Multi-card foundations or tableaus
- Any game where partial multi-card structures are invalid

**Critical Constraints for Multi-Card Operations:**

Without proper constraints, AI players can get stuck in "dead-end" states by building groups one card at a time. Implement these three layers:

**1. AI Candidate Generation Constraints:**

- **Starting new groups requires multi-card intents**: Generate intents with minimum card count when targeting empty piles
- **Single-card additions only to existing valid groups**: Only offer when target already meets minimum size
- **Removal preserves validity**: Only expose options when remaining cards still form valid groups
- **Filter redundant single-card moves**: Track cards covered by multi-card intents to reduce noise

```typescript
// Example: Rummy-style game with MIN_SIZE = 3
// (Replace "meld" with your terminology: set, foundation, build, etc.)

// Generate multi-card group candidates for starting new groups
const groupCandidates = generateValidGroups(handCards); // Returns MIN_SIZE+ card arrays
for (const cardIds of groupCandidates) {
  for (const targetPileId of targetPileIdsForPlayer(playerId)) {
    const pileSize = state.piles[targetPileId]?.size ?? 0;
    if (pileSize === 0) {
      // Empty pile - needs multi-card group
      intents.push({
        type: "move",
        gameId,
        playerId,
        fromPileId: handPileId,
        toPileId: targetPileId,
        cardIds, // Multiple cards (MIN_SIZE+)
      });
    }
  }
}

// Single-card moves only for extending existing valid groups
for (const card of handCards) {
  for (const targetPileId of targetPileIdsForPlayer(playerId)) {
    const existingSize = state.piles[targetPileId]?.size ?? 0;
    // Only allow single-card additions to groups meeting minimum size
    if (existingSize < MIN_GROUP_SIZE) continue;

    intents.push({
      type: "move",
      gameId,
      playerId,
      fromPileId: handPileId,
      toPileId: targetPileId,
      cardId: card.id,
    });
  }
}

// Removal moves only when remaining cards still form valid group
for (const targetPileId of targetPileIdsForPlayer(playerId)) {
  const groupCards = cardsInPile(state, targetPileId);
  for (const card of groupCards) {
    const remainingCards = groupCards.filter((c) => c.id !== card.id);
    if (remainingCards.length > 0 && remainingCards.length < MIN_GROUP_SIZE) {
      continue; // Would leave invalid group
    }
    intents.push({
      type: "move",
      gameId,
      playerId,
      fromPileId: targetPileId,
      toPileId: playerHandPileId,
      cardId: card.id,
    });
  }
}
```

**2. Validation Layer Constraints:**

Even with AI filtering, validation must enforce the same rules for human players:

```typescript
// Example: Replace MIN_SIZE with your game's minimum group size

// Reject single cards to empty group piles
if (targetCards.length === 0) {
  return {
    valid: false,
    reason: `You must create groups with at least ${MIN_SIZE} cards.`,
    engineEvents: [],
  };
}

// Validate remaining cards on removal
if (remainingCards.length > 0 && remainingCards.length < MIN_SIZE) {
  return {
    valid: false,
    reason: `Cannot remove card. Groups must have at least ${MIN_SIZE} cards.`,
    engineEvents: [],
  };
}
```

**Benefits:**

- Prevents AI dead-ends where invalid intermediate states block turn completion
- Matches human player experience (UI typically enforces multi-card selection)
- Reduces AI confusion by eliminating invalid candidate options
- Maintains clear separation between starting groups and extending groups
- Generalizable pattern works for any game with multi-card requirements

**Reference Implementations (Rummy Games as Examples):**

The pattern applies broadly, but these rummy implementations demonstrate it:

- Gin Rummy (3-card melds): `backend/src/rules/impl/gin-rummy.ts`
- Canasta (3-card melds + natural card requirements): `backend/src/rules/impl/canasta.ts`

---

## 11. Multi-Round Games and Deterministic Shuffling

Many card games (Bridge, Kasino, Scopa, etc.) are played over multiple hands or "deals". The engine provides a standard pattern to handle these transitions robustly and ensure fair randomization.

### 11.1 The "Next Round" Overlay Pattern

To provide a natural break between rounds where players can review scores, use the following pattern in `rulesState`:

1. **State Flags**:
   - `hasDealt: boolean`: Tracks if the current hand's cards are on the table.
   - `dealNumber: number`: A counter that increments with every full deck deal.
2. **Round End**:
   - When a hand ends, set `hasDealt: false` and increment `dealNumber`.
   - This state automatically triggers the "Continue to next round" overlay in the frontend.
   - You may leave revealed cards on the table while `hasDealt` is false and gather them when `"start-game"` arrives.
3. **Round Start**:
   - The player clicks "Start next round" (sending a `"start-game"` action).
   - The rule module's `validate` function catches `"start-game"` when `hasDealt` is false.
   - **Shuffle**: Use the game `seed` (from `ValidationState`) and the current `dealNumber` to perform a deterministic shuffle of the deck.
   - **Deal**: Emit `move-cards` events to distribute the _shuffled_ cards.
   - Set `hasDealt: true`.

Shared code reads these fields in one place, `describeLifecycle` in
`shared/lifecycle.ts`, used by the backend and the frontend alike. It takes
the rules state rather than a server-sent flag because clients replay
`set-rules-state` events locally while animating:

- `hasDealt` – `rulesState.hasDealt === true`.
- `awaitingStart` – `rulesState.hasDealt === false`; backend AI turns wait for
  `"start-game"` while this holds.
- `isContinuation` – a later deal, round or hand: `dealNumber > 0`,
  `roundNumber > 1`, `handNumber > 1`, or a non-zero entry in `scores`,
  `gameScore` or `lastHandScore`. The frontend shows "next round" instead of
  "start game" when this holds, and clears the game log when a deal
  starts from a table where it does not (a new game's first deal), never
  between rounds.

The frontend, lobby summaries and AI scheduler use these flags, never
`rulesState` directly. Use the field names above so a game gets the overlay
behaviour without frontend changes.

### 11.2 Deterministic Shuffling

Because the engine's default shuffling only happens once at game creation, rule modules are responsible for reshuffling between rounds. To ensure consistency across clients and AI, this shuffle **must be deterministic** based on the game seed.

Standard utility implementation:

```ts
function createRandom(seed: number) {
  return function () {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fisherYates<T>(array: T[], random: () => number): T[] {
  const shuffled = [...array];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

// In validate('start-game'):
const baseSeed = stringToSeed(state.seed || "GAME_ID");
const random = createRandom(baseSeed + rulesState.dealNumber);
const shuffledCards = fisherYates(deckCards, random);
```

By combining `seed` and `dealNumber`, every round is uniquely randomized but perfectly reproducible.

Shuffle input should be canonical. Avoid building the shuffle list via
`Object.values(state.piles)` or other object-iteration order. Prefer:

- if the `deck` pile currently contains the full deck, use its card order as the
  shuffle input (this preserves seeded scenario expectations for fresh deals);
- otherwise, build the list from `state.allCards` and sort by id so reshuffles
  are deterministic regardless of pile insertion order.

Dealing utilities are available in `backend/src/rules/util/dealing.ts`:

- `gatherAllCards(...)` collects cards back into the deck; pass `previousEvents`
  or `projectedPiles` if you already queued moves so the projection is accurate.
- `shuffleAllCards(...)` performs deterministic shuffling with canonical input.
- `distributeRoundRobin(...)` deals one-by-one in alternating order; use it only
  when the real rules call for round-robin dealing.

Utilities are optional. Use them when they match the game's actual dealing
mechanics, and keep custom dealing when the game requires block dealing or
preserves the remaining deck order.

### 11.3 Dealing Patterns

There are two primary patterns for dealing cards from the deck in a rule module:

#### Pattern A: Direct Deal (Standard)

In this pattern, you calculate the shuffled order in memory and immediately emit `move-cards` events from the `deck` directly to the target hand or table piles.

- **Pros**: Most efficient, cleanest event log, best for current frontend animations (cards fly straight from deck to hand).
- **Current Standard**: All games in this repository should use this pattern.
  The distribution order is still game-specific (round-robin, block dealing, or
  stock order), so do not force a single helper if the rules differ.

#### Pattern B: High-Fidelity Reorder (Alternative)

In this pattern, you first emit a single `move-cards` event from the `deck` back to the `deck` using the shuffled order. Then, you emit distribution events from the deck to hands.

- **Pros**: Explicitly logs the "shuffle" event before the deal begins.
- **Future Use**: May be useful if the frontend later supports specific "shuffling" animations or high-fidelity deck logs.

---

## 12. Common pitfalls

### 12.1 Pre-move confusion

**Symptom:** You check the destination pile for the card and can’t find it.
**Cause:** Rules run in a pre-move model; the card is still in the source pile.
**Fix:** Validate against `state.piles[fromPileId]` and emit `move-cards` yourself.

### 12.2 Forgetting to update actions/scoreboards

**Symptom:** Turn or phase changes but UI buttons/scores don’t.
**Cause:** `set-actions` / `set-scoreboards` not emitted.
**Fix:** Any time `rulesState` or `currentPlayer` changes, recompute and emit both.

Also:

- **Symptom:** You emit `set-scoreboards` / `set-actions`, but nothing shows up.
- **Cause:** Layout has no `widget: "scoreboards"` zone (or, for a keypad, no
  `widget: "actions"` zone), so nothing is rendered inside the table grid (the
  header still shows them). Other actions always show in the bar.
- **Fix:** Add widget zones only if you want in-table widgets; otherwise this is
  expected.

### 12.3 Missing memory

**Symptom:** Scores reset, bidding history disappears.
**Cause:** You changed a local variable but never wrote it back into `rulesState`.
**Fix:** Persist long-lived facts in `rulesState` via `set-rules-state`.

### 12.4 Overusing hidden info

**Symptom:** Rules rely on seeing all hands all the time.
**Cause:** Abusing visibility or stuffing too much into `rulesState`.
**Fix:** Keep games honest; use only information the engine is supposed to know.

### 12.5 Over-engineering the rule module

**Symptom:** Massive state machines, nested mutations, hard-to-follow logic.
**Cause:** Treating rules as a big OO service instead of pure mapping.
**Fix:** Keep rules:

- pure,
- small,
- data-first: read `state`, compute `nextRulesState`, emit events.

---

## 13. Development and debugging tools

`npm run verify` enforces static plugin boundaries, deterministic-rule API
restrictions, typed linting, anti-slop rules, game contracts and browser checks.
Integration tests validate scenario schemas, check candidate soundness and input
immutability, and compare final state with serialized event replay. Each game must
have an automated winner or subsequent-deal scenario. See
[Verification](docs/agents/verification.md) for limits and reproduction commands.

- **Deterministic game log:** Game log in the table menu:
  - generated from authoritative event history (`initialState + event log`),
    with `rulesState.recap` entries as lines (section 9),
  - available for live games and games restored from a save,
  - read as a record of who did what; a move entry carries its piles, count
    and (when the viewer saw them) its cards in `move`, so the frontend names
    piles as the table does. A game's own notation comes from its rule
    module's `formatGameLog`.

- **Fatal error overlay:** A `fatal-error` (a bot that can't move, or a turn
  deadlock) shows a message at the table whose first action takes back the
  last move a person made (section 8.6).

- **Saves:** There is no manual save export/import. Every game is kept in
  the minimal form of `SavedGameSchema` (rules, seed, bots and moves;
  `docs/adr/0006`) and restored by replaying its moves through the current
  rules: offline in the worker's IndexedDB store
  (`backend/src/session/kept-games.ts`), online as the `moves` table, replayed
  after each deploy (`convex/maintenance.ts`).

---

## 14. Design Philosophy: Explicit Intent over Automation

When implementing game rules, prefer **Explicit Intent** over **Implicit Automation**.
What the engine may still resolve by itself, and when a game may settle a
minor choice for the player, is decided in
[ADR 0009](docs/adr/0009-the-engine-resolves-consequences-players-make-choices.md).

### 14.1 The Principle

A move should never have a "hidden" meaning that the engine has to guess. If a player's action could result in multiple distinct logical outcomes (e.g., trailing vs. capturing, or building vs. pairing), the rule module should require the player to express that intent explicitly.

This is achieved by using, preferably, the **destination of a move**, or a **specific action button** if moving is not enough to carry the meaning, to encode the goal of the play. Avoid "sweep" logic where a player performs a generic action (like playing to the table) and the engine automatically triggers secondary consequences based on the state.

### 14.2 Example: Fishing Games (Scopa, Kasino)

In "Fishing" games, a player plays a card from their hand.

- **Automated approach (Avoid):** Player moves card to `table`. Engine detects a capture, moves the card and the captured items to `won`.
- **Explicit approach (Preferred):**
  - `listLegalIntentsForPlayer` detects if a capture is possible.
  - If capture is possible, it returns a move to `${playerId}-won`.
  - If no capture is possible, it returns a move to `table`.
  - `validate` enforces that if a capture _can_ be made, the player _must_ move to the `won` pile.

### 14.3 Why?

1. **UI Feedback:** Moving a card directly to its logical destination (like a "Won" pile or a "Build") provides immediate satisfying feedback.
2. **Bot choices:** Each candidate carries its goal, so the bot weighs a capture and a trail as different moves.
3. **Ambiguity Resolution:** It prevents bugs where the engine incorrectly guesses a player's intent in complex situations.
4. **Consistency:** It ensures that all games in a similar category feel and behave the same way.

### 14.4 Advanced Case: Building (Casino)

In variants of Casino that allow **Building**, a single card (e.g., a 4) might have three legal uses:

1. **Trail:** Move the 4 to the table as a loose card.
2. **Pair:** Use the 4 to capture another 4 on the table.
3. **Build:** Combine the 4 with a 6 on the table to create a "Build of 10".

By following the **Explicit Intent** philosophy:

- Trailing is a move to `table`.
- Pairing is a move to `won`.
- Building is either a move to a specific **Build Pile** or an **Action Button** (e.g., "Build 10").

This removes the need for the engine to guess the player's goal and allows the UI to present clear, distinct choices. It also handles "Value Declaration" (e.g., an Ace being 1 or 14) by requiring the player to click the specific action button for the intended value.

The mental model for everything here:

> **Pre-move snapshot → pure rules → engine events → event log → GameView.**

Once that’s internalized, any new feature or game is a controlled mutation of
those steps.

## Appendix A: Supported card game profile (constraints)

This engine is intentionally limited to a specific family of card games.
This section defines what we currently support **without changing the engine
or UI**.

If a new game violates these constraints, it either needs:

- a simplified variant that fits, or
- explicit engine/UI work (not just “add a new game”).

### A.1 Deck model

Supported:

- Games built on top of a **standard French 52-card deck**:
  - 4 suits (♠ ♥ ♦ ♣),
  - ranks 2–10, J, Q, K, A.
- Any subset or multiple copies of that deck:
  - e.g. 2 decks for Canasta, reduced decks, etc.
- Up to **two jokers**:
  - we assume the usual **red** and **black** jokers,
  - rules may use 0, 1, or 2 jokers (e.g. only red joker, or both),
  - jokers are treated as regular cards by the engine; rules decide their powers.

Not supported (without engine/UI changes):

- Custom, non-standard decks with their own symbol set:
  - Uno, Tarot, collectible card games, etc.
- Decks that require more than the standard suits/ranks + up to 2 jokers.
- Cards that need arbitrary extra attributes visibly rendered in the UI
  (counters, durability, text boxes, long text, etc.).

You can still encode “special cards” logically in `rulesState`, but their
visual representation is limited to the existing suit/rank/joker assets.

### A.2 UI / interaction model

Supported:

- Games that can be expressed with:
  - **piles** of cards (hands, table piles, stock, discard, won piles),
  - **scoreboards** (rectangular tables of numbers/text),
  - **action buttons** (finite sets of choices like bids, passes, “draw”, “start game”).
- Layout expressed as a grid of zones:
  - each zone shows one or more piles, or
  - an actions widget, or
  - a scoreboards widget.
- Interactions that consist of:
  - card moves between piles, and/or
  - clicking action buttons.

Scoreboards:

- The scoreboard system assumes **rectangular tables** (rows × columns).
- We do **not** currently support extremely idiosyncratic historical score
  sheets (for example: the multi-part, specially printed scoreboards used in
  games like Piquet) as first-class objects.
- If such a scoring system can be represented as one or more normal tables,
  or extended in a backwards-compatible way inside the scoreboard system,
  we may model it there in the future.

Not supported (without engine/UI changes):

- Games that require custom widgets:
  - free-form text input,
  - sliders, dials, drawing areas, rich diagrams, timelines, etc.
- Games whose main mechanic is chat/negotiation, not card or button actions.
- Visualisations that can’t be expressed as piles or simple tables:
  - e.g. full board games with arbitrary coordinates and many token types.

If the physical game needs a special UI, we either need to approximate it with
piles/buttons/scoreboards, or do engine/UI work.

### A.3 Turn and phase model

Supported:

- **Turn-based** games that can be modeled as a sequence of discrete moves.
- Phases encoded inside `rulesState`:
  - e.g. `"deal"`, `"bidding"`, `"play"`, `"scoring"`.
- Rules that decide:
  - whose turn it is (`currentPlayer`),
  - what is legal now,
  - when a phase or round ends.

Not supported (without engine/UI changes):

- Real-time “twitch” games requiring reaction speed.
- Fully simultaneous action games where order genuinely doesn’t exist:
  - e.g. everyone reveals choices at once and resolution depends on truly
    simultaneous decisions.
  - We can approximate this by modeling “commit” then “reveal” as two phases,
    but not true simultaneity.
- Asynchronous “play whenever over days/weeks” designs with complex timers
  baked into the engine. (You can track round/turn deadlines in `rulesState`,
  but the engine won’t enforce clocks for you.)

### A.4 Information model

Supported:

- Hidden information via pile visibility:
  - hands visible only to owners,
  - hidden decks/stock piles,
  - public table and won piles.
- Randomness via shuffling:
  - piles marked `shuffle: true` are shuffled deterministically from the game seed.
- Rules logic that:
  - uses only information the engine exposes in `ValidationState`,
  - persists long-term data in `rulesState`.

#### Card IDs and Visibility

- Engine card IDs (`CardId`) are **server-only**.
- Clients receive `CardView.id`, an **opaque, per-viewer** numeric ID.
  - Derived from a per-game secret salt + the viewer key + the engine card ID.
  - Stable for the same `(gameId, viewerKey, engineCardId)` but not comparable across viewers.
- Client `move` intents use `CardView.id` for `cardId`.
- The server resolves `CardView.id → engine CardId` for that viewer **before** calling rules or applying events.
- Animation events sent to clients also use `CardView.id` so the frontend never needs engine IDs.

**Security posture**

- Treat all client-visible IDs as opaque; never parse or infer meaning from them.

Limitations:

- Hidden information is **not cryptographically secure**:
  - clients can still track their own opaque `CardView.id` values over time,
  - this is fine for casual play and AI, not for adversarial cheaters.
- No built-in support for:
  - secret bidding that must be provably unpeekable,
  - on-chain verification,
  - other “hard security” requirements.

If your game requires strong secrecy or anti-cheat guarantees, the engine
as-is is not enough.

#### Derived data is still data

While the engine automatically hides **card faces** (ranks/suits) in hidden piles
per viewer, it blindly forwards `scoreboards` and `rulesState` to all clients.

- **Risk:** If you calculate points based on a player's private hand, such as "Deadwood" points in Gin Rummy for example,
  and write it into a scoreboard, **every opponent can see it** by inspecting
  the `game:view` payload, even if the UI doesn't render it.
- **Mitigation:** Use `deriveScoreboardsForView(state, viewerId)` in your rule
  module to compute sanitized scoreboards for each viewer (e.g. showing "—" for
  opponents' secret values).
- **Rule:** Do not store private derived data in `rulesState` if that state is
  sent to clients. Store it only if it is public knowledge, or compute it
  dynamically per-view.

### A.5 Choices, bids, and numeric input

Supported:

- Finite choice sets exposed as buttons:
  - e.g. discrete bids, “pass”, “double”, “redouble”, “draw”, etc.
- Scoring and accounting handled by:
  - updating `rulesState`,
  - emitting new scoreboards.

Not supported (without engine/UI changes):

- Free-form numeric input from players (e.g. “type any number as a bid”).
- Arbitrary text input (“name your contract in words”).
- Score systems that require arbitrary, per-move numeric entry by the player
  outside the finite set of actions.

Anything the player can choose must be representable as a finite action ID or a
card move, not an arbitrary string/number entered on the client.

### A.6 Tokens, boards, and non-card objects

Supported (with modeling tricks):

- Some “token-like” concepts encoded as special cards:
  - you can treat a token/marker as a card that lives in a pile.
- Simple “board” states encoded in `rulesState` and mirrored in scoreboards.

Not supported (without engine/UI changes):

- Games whose core is a **spatial board** with arbitrary coordinates and many
  piece types (chess, Go, etc.).
- Games with many non-card components that must be rendered distinctly:
  - dice, meeples, multi-track boards.

You can fake simple things as “cards in piles”, but beyond that we’re outside
this engine’s scope.

### A.7 Betting, stakes, and gambling-style games

Important policy constraint:

- We do **not** support games that **require placing real bets**:
  - no money, chips, or betting tokens with engine-level semantics,
  - no pot management as a first-class concept in the engine.
- This includes “pure betting games” like casino-style poker or blackjack
  where the core loop is stake → deal → resolve → pay out.

These games are extremely popular and already have many dedicated
implementations. For this engine, they are not a priority and are treated as
a different category (“betting games” rather than “card games”) in terms of
focus.

We can still support:

- **Betless** variants of such games:
  - e.g. “poker without betting” where you simply score hands,
  - blackjack-like games where the goal is to get as close to 21 as possible
    and points are tracked on a scoreboard.
- Approximating “stakes” purely as:
  - scoreboard values, and
  - action labels (“call”, “fold”, etc.) with no real currency involved.

If a design requires real, persistent betting tokens or money-like flow, that
is outside the current scope of the engine.

### A.8 Special table layouts and geometric formations

Supported:

- Layouts built from **rectangular grid zones** with piles and widgets.
- Reasonably creative arrangements of piles within those zones, using pile
  layout styles to hint at structure.

Not directly supported:

- Games whose rules depend on cards being laid out in a **specific geometric
  shape** that the engine does not model:
  - e.g. certain traditional games (like the Finnish game _Sika_) where cards
    are arranged in a circle or other non-grid formations on the table.
- Exact geometric relationships such as:
  - “left neighbour in a circle”,
  - “distance along a track”,
  - “physical adjacency” beyond what we can model as separate piles.

Most of these games could potentially be **represented approximately** by an
innovative use of pile layout styles and multiple piles (e.g. a ring of piles
visually forming a rough circle), but there is no engine-level concept of
“circle” or “track”.

If the exact geometry is critical to the rules and not just to aesthetics,
we treat that as an engine/UI change rather than a simple new game.

## Game outcome

A finished game has an `outcome` (`shared/outcome.ts`): `won` with the seats or teams that won, `lost` with those left holding the loss (Shithead), or `tie`. Everything that asks whether a game is over, who won or how a seat fared reads it through that module (`isOver`, `outcomeOf`, `outcomeNames`, `seatResult`): the intent step, session, AI scheduling, the bot's playouts, the game log and the end sheet. `winner` stays on the state and view only as the name the game gave its result (a seat, "NS", "Tie at 12"); it is null for a tie as well as while the game runs, so nothing may test it for "over".

A rule module ends a game with `set-winner`; its optional `outcome` says how. Without it the event reads as it always meant (`outcomeOfWinnerName`: null, "DRAW" and "Tie at N" are ties, any other name a winner), so games kept before outcomes existed replay unchanged (ADR 0006). The reducer sets `winner`, `outcome` and clears `currentPlayer` from the event. `test/game-outcome.test.ts` holds every game's recorded play to it.

## Rummy games' shared meld basics

Canasta, Burraco, Pinnacola and Gin Rummy read cards through `backend/src/rules/util/melds.ts`: the `SimpleCard` shape, the ace-low rank order (`RANK_TO_NUM`, `rankNumber`) and which cards stand for others (`wildCardRule("all" | "black" | "none")`, jokers always). Which melds are legal, how they score and what may be added stay in each game: Canasta melds by rank only, Burraco reads a run in any of its wild interpretations, Pinnacola wins jokers from either side's melds, Gin has no wild cards. A meld that would leave a seat nothing it may discard is refused in each game's own terms (Canasta: two cards until the team has a canasta; Burraco and Gin Rummy: see their `validate`; Pinnacola: two cards until the team has a pinnacola and a poker, locked by `test/pinnacola-dead-end.test.ts`).

## Platform module

`frontend/src/platform/` is the one place that tells the installed Android app from a browser ([ADR 0007](docs/adr/0007-native-code-only-behind-a-platform-module.md)). Its `Platform` interface says what the app asks of the device (`isNative`, `holdOrientation`, `onOpenedByLink`); the web adapter does nothing, the Android adapter calls the Capacitor plugins. Components, hooks and connection code import `platform`, never `@capacitor/*` (`test/platform-module.test.ts`). A native addition adds a method to the interface, a no-op to the web adapter and a call to the Android one.

## Table entry

Arriving at a table is one lifecycle, `createTableEntry` in `frontend/src/session/tableEntry.ts` (React glue: `useTableEntry.ts`). App hands it the inputs on every render (connection, family, open tables, the game shown, whether its layout is drawn, the game a link opened) and its ports (the game session's operations and two reports), and renders `waiting()` as the "Opening the table" screen. The entry carries out Play (waits, then bots on the device or a family table in the game's first seat; `cancel` drops it), a link to a game (acted on once per table) and the first deal (once the layout is drawn); `test/table-entry.test.ts` drives it with fake ports. Its rules are these functions: `createFirstDealWatch` (a game against bots deals once its table is drawn, so the cards fly, and each game is looked at once), `playRoute` (Play waits while connecting, then goes to a family table or to bots on the device) and `linkedTable`/`linkedEntry` (a link to a game without a seat sits down in the first free seat, or says the table is full).

## Table display derived once per move

A rule module may implement `deriveDisplay(state)` (`backend/src/rules/interface.ts`): the action buttons and scoreboards the table shows, read from the state the move leaves. After every accepted move that changed something the intent step (`backend/src/intent-step.ts`) appends the `set-actions` and `set-scoreboards` events for it, so every path of the module shows the same display and none can forget it. A module with the hook never emits those two events itself; `test/derive-display.test.ts` plays every such game and holds it to that and to the table showing what the hook says after each move. Every game has moved over except three whose display is deliberately a snapshot taken at chosen moments, not a function of the state: Joker (the Won column and titles change only at bidding and hand end), Scopa (the hand-end scoreboard counts piles before they are gathered) and Pinnacola (the score is shown only at a hand's end). They still emit the two events by hand; deriving them would change what the table shows mid-hand. A derived display always reads the state after the move, so it can differ from a hand-written one that was built from the piles before the move.

## The Ready step

`backend/src/rules/util/ready.ts` holds the shared "everyone presses Ready" step. `pressReady` checks one seat's press (the turn, whether it has pressed) and returns either a refusal worded by the game, or the seats ready now and `waitingFor`: the seat to press next, `null` once everyone has. Bridge, Joker, Kasino, Cribbage, Golf and Shithead use it; each keeps its own refusal messages and carries on from the result (the next phase, whose turn it is, which cards to hide). A game whose step also checks something of its own (Shithead's three hand and three face-up cards) does so after the press is accepted. `test/ready-step.test.ts` holds the step.

## Account

Who this player is and how they sign in is one `Account` (`frontend/src/session/AccountContext.ts`): the sign-in form's state, the actions, whether the family must still be joined and the profile name. `useAccountValue` builds it once in App from the identity session, the family status and the lobby's sign-in settings; Home, Settings and the sign-in sheet read it with `useAccount()` instead of being handed fifteen props. The chosen card set is kept like the other settings (`cardSetAtom`, stored as its plain id by `utils/cardSetStorage.ts`, which `test/card-set-storage.test.ts` holds).

## Trick games' shared helpers

`backend/src/rules/util/tricks.ts` holds what trick-taking games under the plain rule share: `plainTrickWinner` (the highest trump if one was played, else the highest card of the suit led; the game supplies its rank order) and `collectTrick` (the trick's cards go to a pile and the caption under the trick is cleared). Bridge, Briscola, Marjapussi and Katko use them; Joker and Skruuvi have their own winner rules and use only the caption helpers. The caption helpers (`trickCaption`, `clearTrickCaption`) build `set-pile-properties` events, which replace the whole map, so it carries every other pile's properties along from the state the move starts in (`ValidationState.pileProperties`) and clears only the trick's caption. `test/tricks.test.ts` holds both.

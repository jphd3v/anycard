# Convex is the online backend

Status: accepted.

Online play ran on a Node server (Express and Socket.io) on Render, with
Supabase for accounts, family members and saved games. That was three
services to keep configured, and a free Render instance sleeps and drops live
games and every connection. The owner wanted one thing to run, on a free tier,
in Europe, with deployment scripted so nobody clicks through dashboards. The
web app and the Android app also needed a place to be served from and to
connect to.

One Convex deployment (Europe, Ireland) is the online backend. Its functions
in `convex/` hold the game, the sign-in, the family gate, bots and presence;
its static hosting serves the web app; the Android app connects to it
directly, with the addresses baked into the build. `npm run convex:setup` and
`npm run deploy` create, configure and deploy it. A move is one mutation on
the game's one document, and every viewer reads the game through a reactive
query.

The engine stays plain TypeScript. `convex/` imports `backend/src` and
`shared/`; nothing there imports Convex, and `npm run check:agnostic` and the
import boundaries keep it so. The device's worker still runs the same engine
offline.

Consequences:

- No server process stays alive, so there is nothing to sleep, restart or
  deploy around. A move is a transaction, and a deploy replays unfinished
  games from their moves (ADR 0006).
- Presence costs function calls. Each open app sends a heartbeat every 30
  seconds and an expiry check follows it, about 170 calls an hour, 4,000 a
  day. The free plan allows about 1,000,000 calls a month for the team and has
  hard limits, so the usage needs watching (`docs/deploy.md`). A longer
  heartbeat is the first remedy.
- An away person's turn goes to a bot after their heartbeat stops (75 seconds)
  and a further minute, with no connection event to react to.
- Tests and Lighthouse run against a throwaway local Convex backend on their
  own ports, not against a cloud deployment.
- The Supabase and Express-era code is deleted (the identity and persistence
  modules, `backend/src/config.ts`, `supabase/` and the Supabase packages);
  git history holds the migrations. No Supabase data is migrated, and the old
  Supabase project stays untouched online until the owner shuts it down.
  Production is created by the owner with `npm run convex:setup -- prod`.

Alternatives considered:

- **Keep Render and Supabase.** It works and needs no migration, but it keeps
  three services, a paid instance to avoid sleeping, a deploy that drops live
  games, and manual dashboard setup. Its cost was the reason to move.
- **Convex for data only, keeping the Node server for live play.** It leaves
  the always-on server, which was the cost to remove, and gains little.

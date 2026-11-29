# Deploying the server

One Render web service runs everything online: the API, the socket, the built
web app, `/healthz` and `/.well-known/assetlinks.json`. Supabase holds
accounts, family members and online saves in the `anycard` schema. The
Android app plays offline without either; built with a server, it plays online
on this one. Values specific to a deployment (host names, keys, the family
code) live with the owner, never in this repository.

## Render service

| Setting           | Value                                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------- |
| Runtime           | Node, version from `.nvmrc`                                                                 |
| Root directory    | empty (the repository root)                                                                 |
| Build command     | `npm ci && npm ci --prefix backend && npm ci --prefix frontend && npm run build`            |
| Start command     | `npm --prefix backend start`                                                                |
| Health check path | `/healthz`                                                                                  |
| Instances         | exactly one; no autoscaling                                                                 |
| Instance type     | one that does not sleep: a sleeping instance drops live games and every player's connection |

The root install is needed: the backend and the web app both compile
`shared/`, which takes its packages from the root. Don't set `NODE_ENV` to
`production` for the build; `npm ci` would then skip the compilers.

Live games are held in the server's memory, so it runs as one instance. A
restart or deploy drops them, and with autosave on the new server replays every
unfinished game from its save. A deploy briefly runs the old and new server
side by side, and a move made on the old one in that window is lost, so deploy
when no one is playing.

`GET /config` reports the deployed commit (from Render's `RENDER_GIT_COMMIT`)
and whether sign-in is on.

## Environment

The server reads these at run time:

| Variable                    | Value                                                                   |
| --------------------------- | ----------------------------------------------------------------------- |
| `SUPABASE_URL`              | `https://<project-ref>.supabase.co`                                     |
| `SUPABASE_SECRET_KEY`       | the project's secret key; server only                                   |
| `SUPABASE_IDENTITY_ENABLED` | `true`: email-code sign-in and the family gate                          |
| `SUPABASE_AUTOSAVE_ENABLED` | `true`: online games are saved to `anycard.games` and replayed on start |
| `FAMILY_CODE`               | the code family members enter once; required with sign-in on            |
| `MAX_ACTIVE_GAMES`          | optional, default 100                                                   |
| `FINISHED_GAME_TTL_MS`      | optional, default 15 minutes                                            |

The web app is built on Render, so these must be set there too; they are read
at build time and end up in the page:

| Variable                          | Value                                          |
| --------------------------------- | ---------------------------------------------- |
| `VITE_SUPABASE_URL`               | the same project URL                           |
| `VITE_SUPABASE_PUBLISHABLE_KEY`   | the project's publishable key                  |
| `VITE_SUPABASE_EMAIL_REDIRECT_TO` | the service's public address, `https://<host>` |

The build refuses a partial set of the three, or a redirect that is not
`https`. The redirect sends no link: a shared project's email template uses it
to tell AnyCard's code requests apart, and Android App Links take their host
from it. Leave `VITE_SERVER_URL` unset: the web app talks to the origin that
served it.

With sign-in on, the server refuses to start without `FAMILY_CODE` or when it
can't reach the `anycard` tables; the deploy log names what is missing.

## Supabase

The project may be shared with other apps; see
[supabase/README.md](../supabase/README.md)
for what AnyCard may and may not change there. Before deploying a server
version, apply its migrations:

```bash
supabase db push --db-url "<the project's database URL>"
```

Run the installed CLI, not `npx supabase` or the `npm run supabase:*`
scripts, when the command carries the database URL: npm prints each command
line it runs, password included. Never `supabase config push`: it overwrites settings the whole project shares.
A server reading tables a migration has not created yet stops at start.

The Data API keeps its own list of tables. A table a migration adds to
`anycard`, whether created there or moved in with `alter table … set schema`,
may stay missing from it, and the server stops with "Could not find the table
… in the schema cache" although the table is there;
`notify pgrst, 'reload schema'` did not help. Saving **Data API** settings
unchanged restarts the API and fixes it.

In the dashboard:

- **Data API, Exposed schemas:** includes `anycard`.
- **Authentication, Sign In / Providers:** Email on.
- **Authentication, URL Configuration, Redirect URLs:** includes
  `VITE_SUPABASE_EMAIL_REDIRECT_TO` exactly as built. Leave the Site URL to
  whichever app owns it.
- **Authentication, Emails:** the Magic Link and Confirm signup templates each
  have AnyCard's branch, `{{ else if eq .RedirectTo "<VITE_SUPABASE_EMAIL_REDIRECT_TO>" }}`,
  with `{{ .Token }}`, so the e-mail holds the sign-in code; the project
  sends through its own SMTP server.

## Deploying

1. Apply the migrations the new version brings. If one adds a table, save the
   **Data API** settings unchanged before deploying (see Supabase above).
2. Check the Render settings above.
3. Deploy the commit from the Render dashboard (Manual Deploy).
4. `curl https://<host>/config` shows that commit and `"identityEnabled":true`.
5. Run the online check below.
6. Sign in once with a real address, to see the e-mail carries a code.

## Online check

`npm run check:online` plays one online game on a deployed server with two
browser windows. It makes two throwaway accounts through Supabase's admin API,
signs each in through the app's form with a code from that API (no e-mail is
sent), joins the family, checks each sees the other online, opens a Briscola
table in one window and joins it from Open tables in the other, plays, reloads
one window and expects the same seat and cards, and reads the save from
`anycard.games` and both seats from `anycard.game_players`. A third account signs in without
the family code and must be refused: the code, the table list and lookup, and
a game command over the socket. Afterwards it closes the game and
deletes the accounts and the save.

```bash
ONLINE_BASE_URL=https://<host> \
SUPABASE_URL=https://<project-ref>.supabase.co \
SUPABASE_SECRET_KEY=<secret key> \
FAMILY_CODE=<family code> \
npm run check:online
```

`ONLINE_EMAIL_REDIRECT` overrides the redirect the app's code request must
carry (default: `ONLINE_BASE_URL` as given). Failures leave a
trace and a screenshot in `test-artifacts/online-results/`. It is not part of
`npm run verify`: it needs a running deployment and its secrets.

## Android

A Play build plays online when it is built with `VITE_SERVER_URL` set to this
service and the three `VITE_SUPABASE_*` values above; App Links need
`assetlinks.json` served here with the release key. See
[frontend/android/MOBILE_ANDROID.md](../frontend/android/MOBILE_ANDROID.md).

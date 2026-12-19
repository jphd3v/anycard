# Deploying

One Convex deployment runs everything online: the functions in `convex/`, the
database, the sign-in, the scheduler and the built web app (Convex static
hosting). There is no server process to keep alive. The Android app plays
offline without it; built with the deployment's address, it plays online on
it too. The decision is [ADR 0010](adr/0010-convex-is-the-online-backend.md).
Values specific to a deployment (names, keys, the family code) live with the
owner, never in this repository.

Production is set up and deployed by the owner. Agents work against the dev
deployment or the local test backend, and never run the `prod` commands.

## Region

Create deployments in Europe (Ireland, `aws-eu-west-1`), the only European
region. `npm run convex:setup` always asks for it. A deployment's region
cannot be changed afterwards. Convex charges a surcharge for non-US regions on
paid plans, which does not matter on the free plan.

## Two deployments, two address kinds

| Deployment | Created by                     | Used for                                         |
| ---------- | ------------------------------ | ------------------------------------------------ |
| dev        | `npm run convex:setup -- dev`  | `npm run dev`, trying changes online             |
| prod       | `npm run convex:setup -- prod` | the family's games, the web app, the Android app |

Each deployment has two addresses:

- `https://<name>.convex.cloud`: the API the app talks to over a WebSocket
  (`VITE_CONVEX_URL`).
- `https://<name>.convex.site`: HTTP routes. It serves the web app, the card
  art, `/.well-known/assetlinks.json` and the sign-in routes
  (`VITE_CONVEX_SITE_URL`, and `SITE_URL` in the deployment).

The web app is served from the `.convex.site` address and finds its API
through `VITE_CONVEX_URL`, which the deploy sets for the web build.

## Settings and where they live

Nothing secret is in the repository. Local files in `~/.config/anycard/`
(owner-readable only) hold the values; the setup script copies the
deployment's share into the deployment's environment.

| File                                  | Holds                                                                                                       |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `convex.env`                          | `FAMILY_CODE`, and `CONVEX_TEAM` (team slug) if the checkout is not linked to the project yet               |
| `brevo.env`                           | `BREVO_API_KEY`, `BREVO_SENDER` (a sender address verified in Brevo)                                        |
| `frontend.env`                        | `VITE_` values for local development (Vite loads it); not read for an offline Android build                 |
| `release.env`                         | the Play release settings: signing and upload keys (the release takes the production addresses from Convex) |
| keystore, `play-service-account.json` | Android signing and the Play upload                                                                         |

`npm run convex:setup -- dev|prod` creates the deployment if it is missing,
then sets these in it:

| Variable                        | Value                                                                             |
| ------------------------------- | --------------------------------------------------------------------------------- |
| `JWT_PRIVATE_KEY`, `JWKS`       | the sign-in signing key (`scripts/convex-auth-keys.mjs`; an existing key is kept) |
| `FAMILY_CODE`                   | the code family members enter once                                                |
| `BREVO_API_KEY`, `BREVO_SENDER` | sends the sign-in code by e-mail through Brevo                                    |
| `SITE_URL`                      | the deployment's `.convex.site` address                                           |
| `ANYCARD_ANONYMOUS_SIGNIN`      | `1` on dev only: anonymous sign-in for development; removed on prod               |

The script is safe to run again, for example to change the family code. The
`@anycard.test` addresses sign in without an e-mail and are meant for tests;
their codes are readable only through `npx convex run`, which needs a Convex
login. Never put a value from these files into the repository, an issue or a
log.

## Setting up production

Done once, by the owner:

1. Put `convex.env` and `brevo.env` in `~/.config/anycard/`.
2. `npm run convex:setup -- prod`. It creates production in Europe
   (`aws-eu-west-1`); a production deployment found in another region is
   replaced by a new one there and deleted (recoverable for 7 days).
3. `npm run deploy`.
4. Run the online check below.
5. Sign in once with a real address, to see the e-mail carries a code.

## Deploying

`npm run deploy` (the same as `npm run deploy:convex`, `scripts/deploy.mjs`):

1. pushes the functions and the generated rules to the production deployment,
2. builds the web app with `VITE_CONVEX_URL` set and uploads it to static
   hosting (`@convex-dev/static-hosting`),
3. runs `maintenance:rebuildUnfinished`, which replays every unfinished game
   from its moves with the new rules.

A move is one transaction, so a deploy needs no quiet moment: a move either
lands before it or after it. Open apps reconnect by themselves. Card art is
served with `cache-control: public, max-age=14400` and an `etag`.

Logs: `npm run convex:logs`. Type check of the functions: `npm run
typecheck:convex`.

## Releasing everything

`npm run release` (`scripts/release.mjs`) runs `npm run deploy`, the online
check against production and `npm run release:play`, in that order, and stops
at the first failure, so a failing check ships no Play build. Before anything
changes it checks that the tree is clean and HEAD is on `origin/main`, and
finds Java 21, Ruby 3 and the Android SDK, falling back to the Homebrew and
Android Studio defaults when `JAVA_HOME`, `PATH` or `ANDROID_HOME` don't name
them. The check's site address and family code come from the production
deployment. Like `release:play`, it refuses to run from an agent.

## Online check

`npm run check:online` plays one online game on a deployment with two browser
windows. It signs in two `@anycard.test` accounts through the app's form
(reading the codes with `npx convex run`), joins the family, opens a Briscola
table in one window and joins it from Open tables in the other, plays, and
reloads one window expecting the same seat and cards. A third account without
the family code must be refused. Afterwards it removes the accounts and the
game.

```bash
ONLINE_BASE_URL=https://<name>.convex.site \
FAMILY_CODE=<family code> \
ONLINE_CONVEX_ARGS=--prod \
npm run check:online
```

`ONLINE_CONVEX_ARGS` picks the deployment the `convex run` calls use (leave it
out for dev). `ONLINE_CONVEX_URL` overrides the API address, which defaults to
the base address with `.convex.site` replaced by `.convex.cloud`. Failures
leave a trace and a screenshot in `test-artifacts/online-results/`. It is not
part of `npm run verify`: it needs a deployment and its secrets.

## Android

A Play build plays online on the production deployment: `npm run release:play`
asks the Convex CLI for its addresses and refuses one that signs players in
without an email code. App Links take their host from the site address, and
`assetlinks.json` is served by static hosting. See
[frontend/android/MOBILE_ANDROID.md](../frontend/android/MOBILE_ANDROID.md).

## Usage and the free plan

The free plan allows about 1,000,000 function calls a month for the whole
team (dev deployments count too), 0.5 GB of database storage and 1 GB of
database I/O a month. The free plan has hard limits: a deployment that
reaches one is disabled until the window rolls over. Check the current numbers
on the Convex pricing page before relying on these.

The cost that grows with use is presence. Each open app sends a heartbeat
every 30 seconds (about 120 calls an hour) and triggers an expiry check after
each (about 48 an hour), so one open app costs about 170 calls an hour, about
4,000 a day. One app open four hours a day is about 20,000 calls a month; the
budget holds about 200 open-app hours a day. Move and view traffic adds
little: a realistic session measured about 430 calls and 0.004 GB of egress.
A person who leaves the app open all day on a tablet is the case to watch.

Watch it with `npm run convex:usage` (`convex deployment usage`, add `--prod`
for production) and the Usage page in the dashboard. Set a warning threshold
there. If calls run high, the first fix is a longer heartbeat
(`PRESENCE_HEARTBEAT_MS` in `shared/online-table.ts`; the 75 second expiry
follows it).

## Supabase

The previous online backend used Supabase and Render. Their code is deleted
(git history holds the Supabase migrations). No data is migrated. The old
Supabase project and Render service stay untouched online until the owner
shuts them down.

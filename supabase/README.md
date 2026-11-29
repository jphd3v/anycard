# Supabase setup

Online play uses a Supabase project for two things: sign-in with an emailed
code, which also admits family members, and saving online games so the
server restores them after a restart. Without Supabase settings the server
runs with guest identities and keeps games in memory only; that mode is for
local development and tests.

## 1. Install Supabase CLI

Choose one:

```bash
# macOS (Homebrew)
brew install supabase/tap/supabase

# cross-platform without global install
npx supabase --version
```

You can also use the npm scripts in this repo:

```bash
npm run supabase:init
npm run supabase:login
npm run supabase:link
npm run supabase:db:push
```

## 2. Initialize and link this repo

```bash
# from repo root
npm run supabase:init
npm run supabase:login
npm run supabase:link -- --project-ref <your-project-ref>
```

Then apply migrations:

```bash
npm run supabase:db:push
```

This creates AnyCard's own `anycard` schema (family members and online games)
and applies the other migrations.

Then, in the Supabase dashboard:

- **Project Settings → Data API → Exposed schemas:** add `anycard`, so the
  server's client can reach it. Only the server's secret key may read or write
  it; phones never do.
- **Authentication → Email Templates → Magic Link:** include `{{ .Token }}` in
  the email, so it carries the 6-digit sign-in code that players type into
  the app. In a project shared with another app the template serves both
  (see below).

### A project shared with another app

The project may be shared with other apps, each owning only its own schemas
and roles. Settings that hold for the whole project are changed by adding,
never by replacing, so each app keeps working:

- **Schemas:** AnyCard keeps everything in `anycard` and creates nothing in
  `public`. Its migrations touch only `anycard` and AnyCard's own tables.
- **Exposed schemas:** add `anycard`, keep every other entry. Never remove
  another app's schema, and never list a schema that doesn't exist: that
  stops the Data API for every app in the project (`PGRST002`). Removing the
  `anycard` schema means removing its entry first.
- **Redirect allow list:** add AnyCard's address
  (`VITE_SUPABASE_EMAIL_REDIRECT_TO`, exactly as built), keep the rest.
  AnyCard's code requests carry it as their redirect; one missing from the
  list is replaced by the site URL.
- **Email templates:** one template serves every app and branches on the
  redirect. Give AnyCard its own branch,
  `{{ else if eq .RedirectTo "<VITE_SUPABASE_EMAIL_REDIRECT_TO>" }}` with
  `{{ .Token }}`, in both the Magic Link and the Confirm signup templates (a
  new address gets the second). Edit only AnyCard's branch.
- **Anonymous sign-ins may be off** project-wide, as another app may turn
  them off. AnyCard signs in by e-mail code and must not come to depend on
  anonymous users.
- **Accounts are shared:** `auth.users` serves every app. AnyCard's rows
  refer to it with `on delete cascade`, so deleting an account in either
  app removes that person's AnyCard rows too.
- **Migration history:** each app keeps its own; another app may keep its
  ledger in its own schemas. Before `supabase db push`, check that
  `supabase_migrations.schema_migrations` lists only AnyCard's migrations. If the CLI proposes
  `supabase migration repair` for versions that aren't AnyCard's, stop:
  those are another app's history.

## 3. Configure backend environment

Set these in `~/.config/anycard/backend.env` (never in frontend settings):

```bash
SUPABASE_AUTOSAVE_ENABLED=true
SUPABASE_URL=https://<your-project-ref>.supabase.co
SUPABASE_SECRET_KEY=<supabase-secret-key>
SUPABASE_IDENTITY_ENABLED=true
# required when sign-in is on: joining the family needs it
FAMILY_CODE=<a code you give your family>
```

With sign-in on, set frontend public keys in `~/.config/anycard/frontend.env`:

```bash
VITE_SUPABASE_URL=https://<your-project-ref>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=<supabase-public-key>
```

## 4. Security best practices

- Use `SUPABASE_SECRET_KEY` **only** in backend runtime.
- Never expose Supabase secret keys to browser code.
- Keep real keys out of the repository: settings live in `~/.config/anycard/`.
- Rotate the key immediately if leaked.
- Keep `SUPABASE_AUTOSAVE_ENABLED=false` where online games should not be
  written to the database.

## 5. Runtime behavior

- After every change of an online game, its minimal save (rules, seed, bots
  and moves; the same format as games on a device, see `docs/adr/0006`) is
  upserted into `anycard.games` by game id.
- Games are kept for good, finished ones included; nothing deletes them.
- On startup the server replays every unfinished game from its save. A save
  this version can't read is left untouched.
- A save whose later move the current rules refuse is copied, as stored, to
  `anycard.kept_games` before the game continues from the last move that
  replays; the server only adds rows there. If the copy fails, the game stays
  closed and its save untouched until the next start.
- If `anycard.games` or `anycard.kept_games` can't be reached at startup,
  the server stops with a message to apply the migrations and expose the
  schema.
- With sign-in on, the server also refuses to start without `FAMILY_CODE`.
- With sign-in on, it also stops if `anycard.players`, `games` or
  `game_players` can't be reached, naming each one.
- A member's seat in an online game is theirs for the life of the game; it is
  saved with the game (`anycard.game_players`) and given back after a restart.

## 6. What is stored

- Players sign in with a one-time code sent by email (`auth.users.id`).
  With sign-in off, a guest id in browser local storage (`guest-id`) stands
  in; that mode is for local development and tests.
- The backend stores only:
  - family members: account id, the name they chose and when they were last
    seen (`anycard.players`)
  - online games: rules, seed, bots and moves (`anycard.games`)
  - full copies of online games that replay only in part (`anycard.kept_games`)
  - which member sits in which seat of an online game (`anycard.game_players`)
- Frontend local storage stores gameplay hints (`player-id`, `recent-games`) and
  Supabase session data when sign-in is on.

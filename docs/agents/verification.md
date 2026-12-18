# Verification

Run `npm run verify` before declaring a change complete. It checks formatting
without changing source files, runs both linters, type-checks test tooling,
builds the apps, checks engine boundaries, runs contract and game tests, starts
headless browser tests, audits the production frontend with Lighthouse, and runs
Semgrep. Missing tools and failed checks are errors.

`scripts/verify.mjs` runs the steps in order, the fast static checks
(including Semgrep) before the build and the test suites, stops at the first
failure and names the step and where its evidence is. Its first step, `npm run guard`
(`scripts/check-guards.mjs`), fails changes that lower the bar: added lint or
type suppressions, skipped or focused tests, unfinished-work markers, deleted
tests whose code remains, weakened lint rules, strictness settings or
thresholds, removed verify steps, edited migrations, unmarked risky new
migrations and edited or deleted save fixtures. Fix the cause; if a guard rule itself is wrong, ask the owner. The
pre-commit hook runs the guard on the staged diff, then `verify --quick`: the
fast steps (guard, format, lint, types, engine boundaries, contract tests). The
full `verify` runs before `main` is pushed (`.husky/pre-push`). A full
pass with nothing uncommitted records its commit in `.git/anycard-verified`, so
pushing that commit to several remotes verifies it once; the hook refuses a push
of `main` with uncommitted changes, because then verify would not check exactly
what is pushed.

## Save fixtures

Every registered game has at least one recorded save under
`test/fixtures/saves/<rulesId>/`: a `SavedGameSchema` save played by bots
from a fixed seed, with the number of moves that replay and the final state in
engine terms (piles by engine card id, current player, winner, `rulesState`).
The contract suite (`test/save-fixtures.test.ts`) restores each through
`restoreSavedGame`, the path devices and the server use, and requires every
move to apply and the final state to match. Scoreboards are left out: they are
display text and may change freely.

A failing fixture means saved games would now replay differently, or not at
all. Do not re-record it. Per
[ADR 0006](../adr/0006-games-are-kept-and-replayed.md), decide how old games
replay: keep the old behaviour for them (a rules version kept for old games)
or migrate them, and keep the fixture passing. Breaking old games on purpose
is the owner's decision, made explicitly: then delete the fixture, record a
new one and add a dated line for the game under "Breaks the owner chose" in the
ADR. The guard rejects a change that edits or deletes a committed fixture
unless the same change adds that line; adding a new fixture is allowed.

`npm run fixtures:record -- <rulesId>[:people] ...` records a new fixture: bots
play every seat and the script starts each deal, until the game ends or 300
moves are made, and stops with an error, writing nothing, if no seat can
move. It never overwrites a fixture. `:people` has the script
play every seat itself, for a game whose bots can't finish a recording: Kasino
and Canasta were recorded that way.

## Mutation check

`npm run test:mutation -- <rulesId> [--limit N] [--seed S]`
(`scripts/mutation-test.ts`) measures how well a game's tests guard its rule
module. It finds the mutation sites in `backend/src/rules/impl/<rulesId>.ts`
with the TypeScript compiler, so strings and comments are never touched:
`===`/`!==`, `<`/`<=`, `>`/`>=`, `&&`/`||`, numeric `+`/`-`,
`true`/`false`, an integer literal raised by one, a dropped leading `!` and a
boolean `return` negated. Display grid positions (`row`, `col`) are skipped.
The seed (default `mutation`) picks `N` sites (default 25), each kind of
mutation in turn, so the same arguments test the same mutants.

For each mutant it rewrites the module in place and runs, side by side, the
game's fast tests: its scenarios (`npm run test:integration -- <rulesId>`
checks only that game), its save fixture replay, the contract tests whose
source names the game and liveness variant 0. The first failing check kills
the mutant; a mutant still running at three times the unmutated run's time
(at least 30 seconds more) is a timeout and counts as killed. The module is
restored after each mutant and on Ctrl-C; if the process is killed outright,
`git checkout` the file. Each check first runs on the unmutated module; one
that already fails is left out with a warning (and listed under
`failingUnmutated` in the report), since it cannot judge mutants.

It prints the score and each survivor as `file:line  original → mutated`,
and writes `test-artifacts/mutation/<rulesId>.json`. A survivor is a rule
change no test noticed: write the scenario that would, or explain why the
change is harmless (a default never used, a change that plays the same).
Twenty-five mutants take one to two minutes for most games, longer for a
game with a slow liveness run; it is not part of `verify`.

## Screenshots for design review

`npm run shots -- <rulesId>[:moves] ...` lets bots play each game to a move
(default 20) on the offline table, opens that position in a headless browser
at phone, tablet and laptop sizes, upright and on their side, and writes
`test-artifacts/table-shots/<game>-<size>.jpg`, the game's open menu
(`<game>-menu-<size>.jpg`) and Home (`home-<size>.jpg`). It starts its own dev server.
It is for looking at the table, not a check, and is not part of `verify`.

## Setup

```bash
nvm install   # Node version from .nvmrc
npm ci
npm ci --prefix backend
npm ci --prefix frontend
npx playwright install chromium
```

`engine-strict` rejects other Node or npm versions. Install Semgrep 1.180.0 separately. CI installs this version and Chromium's Linux
dependencies.

Semgrep runs with `--config auto`, accepted on purpose: the scan exists to
catch new known-vulnerable patterns, so rules that update upstream are a
feature. The cost is that `verify` can fail without a code change. When that
happens, fix the finding or add a `nosemgrep` comment with the rule id and a
reason. Do not pin or vendor the rules unless a finding that appeared without
a code change becomes a recurring problem. Because the rules are fetched, the
scan is not an offline, pinned regression baseline.

## Short feedback loops

| Change                        | First check                                         |
| ----------------------------- | --------------------------------------------------- |
| TypeScript or JavaScript      | `npm run lint`                                      |
| Verification tooling          | `npm run typecheck:tools && npm run test:contracts` |
| A game's rules                | `npm run test:integration -- <rulesId>`             |
| One failing scenario          | Use the reproduction command printed by the runner  |
| Browser interaction           | `npm run test:ui-smoke -- --grep '<test name>'`     |
| Page accessibility or loading | `npm run audit:lighthouse`                          |

Run the full `verify` after the focused check passes. Keep the failing seed and
add a scenario that asserts the broken behaviour. Fix the cause before changing
expectations, disabling checks, or increasing a move budget. A larger budget is
justified only when the trace shows progress toward the stated milestone.

The contract suite discovers every registered game and requires valid layouts,
scenario schemas, an auto scenario reaching a winner or a later deal, and a
save fixture that replays the same.
For games with multi-card AI moves, configure the scenario's seats as AI players.
Use seeded selection when the first legal move repeatedly avoids a voluntary
end-of-round action. Passing an auto scenario establishes that path's playability;
it does not establish complete rules coverage. Add targeted scoring, illegal-move,
visibility and round-reset scenarios for the behaviour being changed.

`test:integration:liveness` is a separate, longer exploration command. Exhausting
its budget is a failure, not proof of termination or necessarily a game bug.
At a seeded tenth of its steps it also sends one acting seat intents no rule
allows: a card from a pile the seat is never offered to move from, a listed
move sent to a hidden or another seat's pile, the same card twice, a button
it is not offered, and its intent sent by a seat not to move. Each must be
refused (`illegal-intent-accepted` otherwise) and leave the table unchanged.
A module that plays a card where it belongs whatever pile it was dropped on
passes, as long as the result equals that of a listed move.
The existing coverage explorer is useful for branch discovery; coverage alone
is not evidence that a game's scoring is correct.

## Linters

ESLint covers frontend, backend, shared code and the TypeScript test harness.
Type-aware rules reject floating promises, awaiting non-promises and misused
promise callbacks. JSX async event attributes remain supported; React does not
await them, so handlers must handle their own failures. `void` marks intentional
background work and does not catch rejection. Node's test registration functions
are allowed because the test runner owns their promises.

Rule modules cannot import another game's module or the registry. Only the
registry may import implementation modules. Shared code and frontend code cannot
import backend implementation code. Rules and dealing utilities reject direct
`Math.random`, `Date.now`, wall-clock `Date` construction and `performance.now`.
The engine core (`engineCoreFiles` in `eslint.config.js`) runs outside Node too:
it may not import Node built-ins, platform, network, storage or UI packages, or
server session, persistence, identity and transport modules, and may not use
`process`, `Buffer`, DOM globals or `console`. The guard rejects removals from
the core list, except an entry whose file is deleted in the same change, and
additions to the list of exempt core files.
These static checks cover literal imports and direct API references; runtime
repeatability and mutation checks cover additional exercised paths.

`npm run check:agnostic` scans all of `backend/src`, `frontend/src` and
`shared/` except the game modules and the registry. It fails on any registered
game's id (read from `rules/`), on game-specific terms listed in
`scripts/agnostic-config.json`, and on comparing `rulesId` with a literal game
id. There is no per-line exemption; `cardTerms` lists the only ids that are also
generic card vocabulary. The guard rejects removing terms or scan roots and
adding exemptions.

Oxlint runs selected anti-slop rules for chained type assertions and copying
reduce accumulators, plus its native accumulating-spread rule. Vendored sources,
license and upstream revision are under `tools/anti-slop/`. Keep that provenance
when updating. The other upstream policies are deliberately not enabled: this
engine uses `unknown` and runtime validation at data boundaries, and changing
those contracts to satisfy stylistic bans would not prove correctness.

## Browser checks and reports

Playwright owns a throwaway local Convex backend on ports 3011 (API) and 3021
(site), and the frontend on 5176. Lighthouse owns 3012 (API), 3022 (site) and
5180, and builds into `test-artifacts/lighthouse-build/`. Keep those ports
available; identify an existing listener before stopping it. Neither suite
reuses a manually started server. Each run starts the backend with
`scripts/convex-test-backend.mjs` on a fresh data folder under
`test-artifacts/`, with the family code `local-family` and the `@anycard.test`
sign-in. The binary comes from `~/.cache/convex/binaries`; if it is missing,
`npx convex dev --local --once` downloads it. Nothing touches a cloud
deployment. Bot seats run the same simulation bot as the deployed backend.
Only the integration runner's auto scenarios take the first legal intent (or a
seeded one).

The browser tests load a production build of the frontend (built like the
APK's into `test-artifacts/ui-smoke-build/`, with `VITE_CONVEX_URL` pointing at the
test backend, served by `vite preview`), not the
dev server: the build's CSS minifier rewrites rules the dev server keeps as
written, and once left the phone table's pods off centre only in the app. A
frontend change shows only after the suite restarts, `test:ui-watch` included.

The all-games browser suite checks creation, seat joining and table rendering.
The integration suite checks game progression and replay. Browser failures retain
a screenshot and a Playwright trace under `test-artifacts/`; CI uploads
these artifacts. Open a trace from the HTML report (`npm run test:ui-report`) or
with `npx playwright show-trace <trace.zip>`.

To watch the browser tests play, run `npm run test:ui-watch`. It opens
Playwright's UI mode, where each test can be run and stepped through with
screenshots and a timeline. It is for people; routine agent runs and CI stay
headless.

To follow one test in a real browser window, run
`npm run test:ui-headed -- --grep "<test name>"`. It runs a single worker, so
the windows do not pile up.

Lighthouse audits both the welcome dialog and the dismissed-dialog lobby, with
three runs per page. Named accessibility audits, console errors, HTTP status and
the script transfer budget block verification. Aggregate performance and
accessibility scores are warnings; timing depends on the machine. Reports are
written to `test-artifacts/lighthouse/`, never published to a public report server.
These audits do not measure an entire interactive game or prove accessibility.

The workflow in `.github/workflows/verify.yml` runs the same command on
GitHub, but only when started by hand (Actions tab, "Run workflow"): GitHub's
free Actions minutes are limited, and the pre-push hook already runs the full
verify locally.

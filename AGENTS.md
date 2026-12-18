# AGENTS

This repository is edited by humans and automated coding agents. This file is
the entry point: it says which doc to read for a task and which rules apply to
every task.

## 1. Mental model

- The backend is an **event-sourced universal card engine**.
- Each game is a **plugin**: one rule module under `backend/src/rules/impl/`
  and one config folder under `rules/<rulesId>/`.
- The frontend is generic: it renders cards, piles, scoreboards and action
  buttons from data and knows nothing about specific games.

## 2. Which doc to read

| Task                                                     | Read                          |
| -------------------------------------------------------- | ----------------------------- |
| Engine, UI, layout, AI, bug fixes                        | `ARCHITECTURE.md`             |
| Add or make a game playable ("new game" mode, section 4) | `ADDING_NEW_GAME.md`, in full |
| Checks, setup, failing verification                      | `docs/agents/verification.md` |
| Deploying, hosted settings, the online check             | `docs/deploy.md`              |
| Domain terms and decisions                               | `CONTEXT.md`, `docs/adr/`     |
| Project conventions                                      | `CONTRIBUTING.md`             |

For table layout, responsive presentation, menus, player indicators or messages,
also read [docs/table-design.md](docs/table-design.md). Follow its visual review
criteria and check its pending UI work before proposing or implementing changes.

If it is unclear whether a task is an engine change or a new game, treat it as
an **engine change** unless the user says "use the existing engine as-is" or
"do not touch the engine". Do not mix the two modes.

## 3. Rules for every task

1. **Plan first.** State what you will change, in which files, and why. Keep
   edits small and targeted; do not reformat or reorder a file to touch one
   function.
2. **Keep the engine universal.** Shared code never names a game: no
   `if (rulesId === "bridge")` in generic layers, no game-specific layouts or
   conditionals. Game behaviour lives in the game's rule module and
   `rules/<rulesId>/`. `npm run check:agnostic` enforces this.
3. **No new concepts unasked.** No new env vars, event types, global config
   keys, cross-cutting abstractions or large dependencies, and no repo-wide
   formatting or renaming, unless the task asks for it.
4. **Docs over code guesses.** If `ARCHITECTURE.md` says X and the code does Y,
   X is the design goal; propose aligning the code. Change core concepts, event
   types or behaviour only together with the doc.
5. **Ask, don't guess.** If the spec is ambiguous, stop and ask.
6. **Pre-move model.** Rules see the snapshot before the move; every consequence
   of a legal move is an engine event. Never reintroduce post-move semantics.
7. **Deterministic code only.** Move validation and bots are deterministic
   code, never LLM-based.
8. **Hidden information** stays hidden: respect the visibility model, and stop
   and ask if a game's needs conflict with it.
9. **Multi-round games** shuffle deterministically from the game `seed` and
   `rulesState.dealNumber`; the engine shuffles only once, at creation. See
   `ARCHITECTURE.md`, Section 11.
10. **Bot contract.** A bot policy returns exactly one intent from the seat's
    candidates. Candidate ids are opaque (`c0`, `c1`, ...); do not parse them
    in the engine. If you change the policy or its candidates, update "Bot
    seats" (Section 7) and "AI Contract and Types" (Section 10) in
    `ARCHITECTURE.md`.
11. **Avoid breaking games.** Prefer backwards-compatible API changes, then
    migrate games one by one; if you must break something, describe what rule
    modules need to change.
12. **Refactors preserve behaviour.** Never weaken an invariant or change
    behaviour under the label of cleanup or rename.

## 4. New-game mode

Applies when asked to add a game or make one playable with the existing engine.
Follow `ADDING_NEW_GAME.md` literally. In short:

- You may add only `backend/src/rules/impl/<rulesId>.ts`, `rules/<rulesId>/**`,
  `test/integration/scenarios/<rulesId>/**` (required),
  `test/fixtures/saves/<rulesId>/**` (required, recorded last), and the
  registration in `backend/src/rules/registry.ts`.
- You must not change shared engine or frontend code, event types, the
  validation pipeline, AI infrastructure, sockets, dependencies, env vars or
  other games.
- Games do not import or reference each other.
- If the game cannot fit these limits, stop and ask the user; do not loosen
  them.

## 5. Definition of done

- Run `npm run verify` from the root after changes. A task is done only when it
  passes. If you cannot run something, say so and name what you would have run.
- Run browser tests headless. The test runners own their servers; keep ports
  3011/5176 and 3021 (Playwright), 3012/5180 and 3022 (Lighthouse) free, and identify any
  existing listener before stopping it.
- Setup, focused checks, game regressions and failure artifacts:
  `docs/agents/verification.md`.

## Agent skills

### Issue tracker

GitHub Issues in the private repository (`origin`), through `gh`. See
`docs/agents/issue-tracker.md`.

### Pushing and publishing

Once `npm run verify` has passed in a session with the owner, push `main` to
the remotes `.husky/pre-push` allows. Publishing the source is the
owner's step: agents run only `npm run publish:public -- --dry-run` and report
what it lists. See `docs/publishing.md`.

### Domain docs

Single-context: `CONTEXT.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.

<!-- BEGIN:convex-agent-rules -->

## This is NOT the Convex you know

<!-- prettier-ignore -->
This version of Convex may differ from your training data: APIs, conventions and
recommended components may all have changed. Before writing any Convex code,
read `node_modules/convex/docs/what-to-use-when.md` first, then the relevant
guide in `node_modules/convex/docs/`. They match the installed version.

`node_modules/convex/docs/index.md` lists every page.

`npx convex dev` adds this block back if it's removed, so commit it with your
work.

<!-- To turn this off, run npx convex ai-files disable. -->
<!-- END:convex-agent-rules -->

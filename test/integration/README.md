# Deterministic Integration Tests

## Goals

- Fast, deterministic checks that games are playable end-to-end (legal moves, scoring, winners).
- No browser/MCP dependency.
- Easy to run alongside lint/build.

## Testing policy (for agents)

- Default to short, scenario-based tests that target the most important rules.
- Use the smallest number of moves that proves the rule or transition.
- Every registered game requires an auto scenario reaching a winner or a subsequent deal.
- Use a fixed seed, explicit move cap and either `first-legal` or `seeded` policy.
- Add scripted assertions for scoring and edge cases; auto playthroughs do not prove all rules.
- If a rule accumulates engine events and then resets/deals, project piles from the accumulated events before building reset `move-cards` (see Bridge fix).

## TDD loop (high-level)

1. Write or extend the scenario(s); often the act of writing reveals inconsistencies.
2. Run the tests and observe the first failure.
3. Diagnose the rule/engine behavior that caused the failure.
4. Fix the issue and rerun until the suite is green.
5. Look for similar patterns in other games or shared engine code.
6. Update docs if the finding is worth preserving to prevent regression.

## Recommendation

Use rules-engine integration tests rather than UI E2E for the baseline.

These tests should:

- Load the game initial state with a fixed seed.
- Drive the rules engine with a deterministic list of intents.
- Apply emitted engine events to a local game state.
- Assert key checkpoints (current player, phase, scoreboards) and final winner.

## Why not full E2E for the baseline

- Current MCP-based E2E is non-deterministic and slow.
- UI automation adds noise unrelated to rules correctness.
- A backend-only loop is faster and easier to debug.

## Why not only unit tests

- Unit tests validate individual helpers but do not prove a game is playable.
- Integration tests exercise the real rules module, events, and scoring.

## Runner

The runner drives the rules engine directly (no browser) by:

- loading initial state with a fixed seed,
- running each intent through the engine's intent step (`backend/src/intent-step.ts`),
  the same pre-validation, rule validation, event checks and fold a live game uses,
- checking optional expectations.

An engine event the live engine would skip (it does not fit the state) or fail
to apply fails the scenario.

Run all scenarios recursively:

```bash
npm run test:integration
```

Run scenarios for a specific game (e.g. durak):

```bash
npm run test:integration -- durak
```

Run cross-game liveness/deadlock detection sweep:

```bash
npm run test:integration:liveness
```

Run a specific scenario file:

```bash
npm run test:integration -- durak/durak-basic.json
```

## Coverage

Collect integration coverage for game rule modules:

```bash
npm run test:integration:coverage
```

Run coverage and enforce per-game threshold (default 90% line coverage):

```bash
npm run test:integration:coverage:verify
```

The checker reports coverage per file under `backend/src/rules/impl/*.ts` and
fails if any game rule module is below the threshold.
Set `RULES_COVERAGE_THRESHOLD` to override (for local experiments).
Use `COVERAGE_EXPLORE_VARIANTS` and `COVERAGE_EXPLORE_MAX_MOVES` to tune the
extra deterministic coverage exploration phase.
Set `COVERAGE_EXPLORE_PROBE_EVERY` (>0) to add periodic invalid-intent probes.

### Liveness/deadlock sweep tuning

`test:integration:liveness` plays seeded matches of every game, each seed in
its own process (`LIVENESS_JOBS` at a time, default the core count). Random
play mostly sheds a card from the acting seat and otherwise picks any legal
intent. Every step it checks the global invariants below and fails on:

- no seat with a legal intent while the game is not over,
- a current player with no legal intents while another seat has some,
- a current player with view intents but no bot intents (a bot seat could not move),
- no current player while the game is neither over nor waiting for start-game
  (no bot would be scheduled),
- an offered intent the engine refuses: every button in the acting seat's bot
  and view lists and four card moves from each, picked at random (all of them
  would take minutes in the rummy games), or bot and view lists that offer
  different buttons,
- a card shown to a viewer who may not see it: every seat's and the
  spectator's view after the move, built by the live projection, may carry no
  engine card id, and no rank, suit or label of a card in a pile hidden from
  that viewer, in the piles, the move's events or the move's label,
- a repeated state, or no new deal within `LIVENESS_DEAL_MOVES` moves,
- a turn that can never end. After 20 actions in a row by one seat the runner
  takes back what it can and searches for a sequence that passes the turn.

When the run ends, it is saved as a device or the Convex backend saves it, restored
through `restoreSavedGame` and replayed move by move; every step must equal the
live game. At a table with no bots (every third seed), the last three moves
are then taken back one at a time (`game:take-back`), each landing on the state
before that move, and played again to the same end.

Random play need not finish a long match (a bridge rubber, a gin match): a
match still dealing when the budget runs out passes as "still dealing". A
single-hand game must finish within the budget.

`test:integration:bots` (`LIVENESS_POLICY=bot`) plays whole matches with every
seat a bot through the live turn code (`runAiTurn`: the seat's projection, the
simulation policy, the intent pipeline), pressing start-game and later deals
for the table. It fails on a fatal error, an engine warning, a bot turn that
changes nothing, a missing current player, 600 bot moves without a new deal,
or a match not finished within the budget. Bots search with a small budget so
every game fits in a verify run; `LIVENESS_BOT_BUDGET=live` uses the live
search budget instead, which is much slower.

`npm run test:completion`, a step of `npm run verify`, runs both sweeps: three
random seeds and one bot seed per game.

Useful env vars:

- `LIVENESS_RULES` comma-separated rules IDs (e.g. `crazy-eights,cribbage`)
- `LIVENESS_VARIANTS` number of seeds per game (default `12`)
- `LIVENESS_VARIANT_START` seed offset (default `0`)
- `LIVENESS_MAX_MOVES` move budget per seed (default `2200`; gin-rummy `5000`)
- `LIVENESS_DEAL_MOVES` moves allowed without a new deal (default `1500`)
- `LIVENESS_REPEAT_LIMIT` repeated-fingerprint limit before loop fail
- `LIVENESS_JOBS` processes at a time
- `LIVENESS_DUMP=<dir>` writes a failing seed's state and events to `<dir>`

Reproduce one failing seed (add `LIVENESS_POLICY=bot` for the bot sweep):

```bash
LIVENESS_RULES=<rulesId> LIVENESS_VARIANT_START=<variant> LIVENESS_VARIANTS=1 npm run test:integration:liveness
```

## Determinism and speed

- Use a fixed `seed` for each scenario.
- Avoid random AI or UI interaction.
- Prefer concise scenarios that reach a winning state quickly.

## Scope boundaries

- Keep MCP playthroughs in `test/e2e/` for optional UI checks.
- Integration tests should never require a browser or network.

## Structure

- `test/integration/scenarios/` for deterministic playthroughs, organized by game subfolders.
- `test/integration/runner/` for the scenario runner and helpers.
- One folder per game (e.g. `scenarios/bridge/`).
- Multiple scenario files per game (e.g. `bridge-basic.json`).

## Scenario format

Each scenario is a JSON file in `test/integration/scenarios/`. Files prefixed with
`_` are ignored (use `_template.json` as a starting point).

Required fields:

- `rulesId` (string)

Optional fields:

- `id` (string)
- `tags` (string[]) - for coverage gating (e.g. `["basic"]`, `["round-reset"]`)
- `seed` (string)
- `gameId` (string)
- `players` (array of `{ id, name?, bot? }`)
- `initialRulesState` (object) - shallow-merged into the loaded game
  `rulesState` before the first intent; useful for targeted regression setups
- `expect` (object with `winner`, `currentPlayer`, `actions`, `scoreboards`, `rulesState`, and optional pile/pileProperties/cardVisuals checks)

`intents[]` supports additional assertion helpers:

- `expectedError` (string): intent must fail with a message containing this text
- `expectEvents` (object): asserts emitted engine event types for that intent
  - `includeTypes`: event types that must appear at least once
  - `excludeTypes`: event types that must not appear
  - `exactTypes`: exact multiset of emitted event types (order-insensitive)
  - `minCounts` / `maxCounts`: per-type lower/upper bounds
- `probeLegalIntents` (number): call `listLegalIntentsForPlayer` this many times
  before executing the intent (useful for guarding against validation probe
  side-effects)

Example (assert trick completion emits an announcement):

```json
{
  "type": "move",
  "playerId": "P2",
  "fromPileId": "P2-hand",
  "toPileId": "trick",
  "cardId": 27,
  "expectEvents": {
    "includeTypes": ["announce", "set-rules-state", "set-scoreboards"]
  }
}
```

### Scripted mode (default)

Provide an explicit `intents` list.

```json
{
  "id": "bridge-basic",
  "tags": ["basic"],
  "rulesId": "bridge",
  "seed": "INTEGRATION-SEED",
  "intents": [{ "type": "action", "playerId": "P1", "action": "play" }]
}
```

### Auto mode (completeness tests)

Let the runner pick the first legal intent each step.
Use `stopWhen` to end the run once a milestone is reached (useful for long games):
`dealNumberAtLeast` stops once that deal starts, `awaitingNextDeal: true` stops
when a finished hand waits for start-game. Without one, an auto run must reach
a winner; running out of legal intents is a failure.

```json
{
  "id": "bridge-complete",
  "tags": ["auto-playthrough"],
  "rulesId": "bridge",
  "seed": "BRIDGE-INTEGRATION-1",
  "mode": "auto",
  "auto": {
    "policy": "first-legal",
    "maxMoves": 10000,
    "stopWhen": {
      "dealNumberAtLeast": 2
    }
  }
}
```

## New game coverage tags

For newly added games, tag scenario files and cover these required tags:

- `basic`
- `illegal`
- `scoring`
- `round-reset`
- `auto-playthrough`

## Helper: list legal intents

Use the inspect helper to print legal intents step-by-step (and advance with the
first legal intent). This is useful for building scripted scenarios.

```bash
npm run test:integration:inspect -- bridge BRIDGE-INTEGRATION-1 20
```

## Deriving card IDs from a seed

Scenario intents use `cardId`, so you need the dealt hands for a specific seed.
A quick way is to run a small `tsx` snippet and print the piles after
`start-game`.

Example (Kasino):

```bash
npm --prefix backend exec -- tsx -e "import { loadAndValidateGameConfig } from './backend/src/game-config.ts'; import { runIntentStep } from './backend/src/intent-step.ts'; const seed='KASINO-INTEGRATION-1'; const state={...loadAndValidateGameConfig('kasino', seed), gameId: 'kasino-integration'}; const intent={type:'action', gameId: state.gameId, playerId:'P1', action:'start-game'}; runIntentStep(state, [], intent).then((result)=>{ if (!result.ok) throw new Error(JSON.stringify(result)); const next=result.applied.at(-1).stateAfter; console.log('P1', next.piles['P1-hand'].cardIds); console.log('P2', next.piles['P2-hand'].cardIds); console.log('table', next.piles['table'].cardIds); });"

```

## Scenario validation

`runner/scenario-schema.ts` validates every selected file before executing moves.
Unknown keys, missing seeds, numeric `auto` settings and empty unasserted scenarios
fail. `expectedError` keeps deliberately illegal moves expressible. Empty `intents`
are allowed only with explicit initial-state expectations. Missing paths and empty
selections exit nonzero.

Auto mode supports `policy: "seeded"` to select legal intents with the scenario
seed. Use `players` with `bot: true` when testing AI-specific candidate generation.
A move cap without a winner or the requested milestone fails. Each scenario's final
state must equal a replay of its JSON-serialized event log. Every validated move
must leave its inputs unchanged (the runner freezes them, so a mutation throws
where it happens); rejected moves must emit no events.

## Built-in runner invariants

Before scenarios are executed, the integration runner performs global checks:

- Deterministic shuffle/deal checks:
  - seed repeatability / reset behavior / pile order
  - deterministic initial `start-game` deal across all registered rulesets
- Legal-intent isolation checks across all registered games:
  - `listLegalIntentsForPlayer` must be idempotent for the same snapshot.
  - every listed legal intent in the opening six sampled states must validate successfully against the same snapshot.
  - Legal-intent probing must not mutate live `GameState`.
  - Legal-intent probing must not mutate its `ValidationState` snapshot.
  - the intent step must be deterministic/idempotent for the same pre-move inputs.
- Engine event contract checks:
  - every emitted engine event must match `GameEventPayloadSchema`.
- State integrity checks during scenario execution:
  - card conservation: each card ID must appear in exactly one pile.
  - turn ownership: non-turn players must not have playable intents (except global
    `start-game` action).
  - terminal contract: when `winner` is set, `currentPlayer` must be `null` and no
    legal intents may remain.
  - deferred round reset guard: between-round transitions must not gather/reset the
    table too early before the next `start-game`.

Use the printed `cardIds` to author deterministic `move` intents.

## Building a complete Kasino scenario

A full-game scenario means multiple deals until someone reaches 16 points.
A practical approach:

1. Start with a fixed seed and record the initial deal.
2. Script a short, deterministic sequence that exercises key rules:
   - a capture (move to `P1-won`/`P2-won`)
   - a trail to the table
   - end-of-hand cleanup (last capturer collects remaining table cards)
3. Repeat for additional deals by issuing `start-game` when `rulesState.phase`
   returns to `dealing`.
4. Add final `expect` assertions for `winner` and `scoreboards`.

For a full game you will likely need multiple rounds of scripted moves. That is
expected: Kasino's win condition (16 points) usually requires several deals.
Keep scenarios focused and add just enough moves to reach a deterministic win.

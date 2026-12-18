# Tests

This folder groups automated tests and test assets.

## Structure

- `test/*.test.ts` - contract tests: engine, session, frontend modules and the
  repository's checks, run with Node's test runner.
- `test/integration/` - deterministic, backend-only rules integration tests.
- `test/ui-smoke/` - Playwright UI smoke tests for engine/UI changes.
- `test/online/` - the online check against a Convex deployment
  (`docs/deploy.md`); not part of `npm run verify`.
- `test/android/` - Maestro flows for the offline Android APK
  (`frontend/android/MOBILE_ANDROID.md`).

## Start here

- Integration baseline doc: `test/integration/README.md`
- Checks and failure artifacts: `docs/agents/verification.md`

## Expectations

- Adding a new game requires deterministic integration scenarios under
  `test/integration/scenarios/<rulesId>/` with full rules coverage.
- Engine/architecture/UI changes require coverage in `test/ui-smoke/`.

## Run

```bash
npm run test:contracts
npm run test:integration
npm run test:integration:coverage:verify
npm run test:ui-smoke
```

## Inspect legal intents

```bash
npm run test:integration:inspect -- <rulesId> [seed] [maxMoves]
```

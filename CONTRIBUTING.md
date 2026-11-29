# Contributing

Thanks for your interest in AnyCard! This guide is intentionally short and
points you to the authoritative docs to avoid duplication.

## Start here (pick the right doc)

- **Engine / architecture / UI changes**
  - Read `ARCHITECTURE.md` end-to-end.
  - This is the single source of truth for engine behavior and concepts.
- **Add a new game (plugin only)**
  - Read `ADDING_NEW_GAME.md` and follow it literally.
  - Do not change engine or frontend code unless explicitly asked.
- **Using coding agents**
  - Read `AGENTS.md` for the agent-specific workflow and constraints.

If the task is ambiguous between engine changes and adding a game, treat it as
an engine change and read `ARCHITECTURE.md`.

## Workflow expectations

- Keep changes minimal and scoped; avoid repo-wide formatting or refactors.
- Do not introduce new engine event types, schemas, or env vars without an
  explicit request.
- Adding a new game requires deterministic integration scenarios under
  `test/integration/scenarios/<rulesId>/` with full rules coverage.
- Engine/architecture/UI changes require coverage in `test/ui-smoke/`.
- After changes, run `npm run verify` from the repo root. This runs formatting
  checks, ESLint and anti-slop, type checking, builds, contract tests, integration
  tests, UI smoke tests, Lighthouse, and a security scan. A task is only considered complete once `npm run verify` passes.
- If you cannot run the full suite, at minimum run the relevant subset and
  report what you ran:
  - `npm run lint` – linting
  - `npm run build` – TypeScript compilation
  - `npm run test:integration` – integration tests (all games)
  - `npm run test:integration -- <rulesId>` – integration tests (single game)
  - `npm run test:ui-smoke` – Playwright UI smoke tests (headless only)

See [Verification](docs/agents/verification.md) for setup, reproduction commands
and report locations.

## Questions or uncertainty

If the requirements are unclear or seem to conflict with the docs above, stop
and ask before making assumptions.

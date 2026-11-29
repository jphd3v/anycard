# Integration Scenario Templates

`_template.json` is a scaffold for new game integration scenarios and is not
executed by the test runner (files prefixed with `_` are skipped). Copy it to a
new file and fill in real intents and expectations for the target ruleset.

## Required tags

For new games, each scenario file must include a `tags` array. The following tags
are **required** for minimum coverage — `npm run check:game-scenarios -- <rulesId>`
verifies that all are present:

- `basic` — core gameplay flow (deal, play, turn changes)
- `illegal` — rule violation rejection (use `expectedError` on illegal intents)
- `scoring` — scoring calculations and scoreboard updates
- `round-reset` — multi-round transitions (if applicable)
- `auto-playthrough` — randomised fuzzing via auto mode

## Cross-references

- Full scenario format and auto mode documentation: [`../README.md`](../README.md)
- Adding new game guide (integration test section): [`ADDING_NEW_GAME.md`](../../../ADDING_NEW_GAME.md) § 6

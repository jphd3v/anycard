# Rule modules declare their own Seat Order and call a shared turn-order seam

Reviewing golf, ristiseiska, and canasta for the same shape of duplication
that shithead had before commit `b5e7376` ("Fix turn order") found:

- **golf** rotates `state.players` array order directly, but is a strictly
  2-player game, where array order and clockwise order can never diverge —
  not at risk, left untouched.
- **canasta** already declares an explicit fixed seat constant
  (`const PLAYERS = ["S", "W", "N", "E"]`) and never touches `state.players`
  order for turn progression — already doing the right thing, in its own
  way. Left untouched; migrating it would move working code for no gain.
- **skruuvi** has its own more elaborate clockwise/partnership logic
  (`defendersClockwiseFrom`, `nextMainClockwiseFrom`) tied to bidding teams,
  not a plain seat rotation. Out of scope here.
- **ristiseiska** rotates `state.players` array order directly (`P1 → P2 →
P3`), exactly like shithead did before the fix. Checking its own layout
  file (`rules/ristiseiska/ristiseiska.layout-landscape.json`) shows seats
  placed physically clockwise as P1 → P3 → P2 — the same non-alphabetical
  arrangement shithead has. **This was not a hypothetical risk: it was a
  live bug**, confirmed by running the fix and watching the existing
  `ristiseiska-rules` integration fixture fail with "It is not your turn" —
  the fixture had baked in the wrong (buggy) turn order as its expectation.

We extracted `backend/src/rules/util/turn-order.ts` — a small module with
three functions (`activeSeatOrder`, `nextInSeatOrder`,
`seatOrderStartingAfter`) — and migrated both shithead and ristiseiska onto
it, each still declaring its own `CLOCKWISE_SEAT_ORDER` constant (seating is
part of a game's physical layout, not something the shared module should
guess or infer). The deletion test: before this, fixing the bug class
required visiting each rule module's own reimplementation individually, as
happened for shithead alone; now the bug fix (and any future game with the
same shape of seating) is one seam, not N reimplementations.

We deliberately did **not** force canasta or skruuvi onto the same seam —
neither had the bug, and moving working code onto a shared abstraction
without a real defect to fix would be motion without leverage.

## Fixture update

`test/integration/scenarios/ristiseiska/ristiseiska-rules.json` asserted
`P1` as the actor after P3's opening move and `P2` as the resulting
`currentPlayer` — both encoded the pre-fix bug. Updated to `P2` acting
(playing a different card, since the original card wasn't in P2's hand),
`P1` as the resulting `currentPlayer`, and corrected hand-count
expectations (P1: 18, P2: 16, P3: 16, reflecting P1 still holding the extra
card from an uneven 52/3 deal).

## The awaiting-start gate stays in each rule module

Every rule module gates play behind start-game in both `validate` and
`listLegalIntentsForPlayer`, and the same "only start-game before the deal"
shape repeats across them. We did not move it into the engine's
pre-validation or into a shared `rules/util` helper. Games begin in
different ways (skruuvi offers a separate Bolshevik session start next to
start-game), so an engine-level gate would need to learn each game's start
actions, and a shared helper would move working code without a defect to
fix.

Instead `test/lifecycle-contract.test.ts` holds every registered game to the
convention the frontend and the AI rely on (`hasDealt` via
`shared/lifecycle.ts`): while a table awaits start, start-game is offered,
no card can be played, and an action is accepted only if the game lists it.
It found one real defect when added: gin-rummy accepted start-game after a
finished hand but listed nothing, because its `phase === "ended"` check ran
before the `hasDealt` check.

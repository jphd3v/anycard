# Host-gated actions have two authorization policies, not one

Status: superseded. Seat claims and hosts were removed: a seat belongs to
its holder for the life of the game and anyone seated may restart it
(`backend/src/session/seat-holders.ts`).

When extracting `backend/src/identity/host.ts` out of `socket.ts` (the
deepening candidate ADR-0001 flagged but deliberately left unaddressed), we
found the four existing host-gated call sites did not all encode the same
policy, even though three of them looked identical:

- `toggle-ai`, `reset-game` (x2): opportunistic. If no host is established
  yet, the requester is authorized _and_ becomes host. Implemented as
  `ensureHostOnFirstJoin` followed by `authorizeHostAction`.
- `release-seat`'s force-release check: strict. If no host is established
  yet, the requester is **not** authorized to force-release. Implemented as
  `isEstablishedHost`, with no call to `ensureHostOnFirstJoin` beforehand.
- `DELETE /active-games/:gameId` (ending a game from the lobby): strict, for
  the same reason as force-release: it discards the game for everyone.

This was not a bug: force-release is a materially more consequential action
(seizing another player's seat) than toggling AI or resetting a game, so
requiring an already-established host — rather than letting the first caller
both become host and force-release in the same action — is a deliberate,
stricter gate.

We kept both policies as named operations on `host.ts`'s interface
(`authorizeHostAction` vs `isEstablishedHost`) rather than collapsing them
into one function with a flag, so a reader of a call site sees which policy
applies without having to trace a boolean parameter back to its call site.
`isEstablishedHost` is also reused as the plain "is this viewer the host"
read for UI metadata (`index.ts`, the viewer projection), since that's the same strict
query, not a third policy.

If a future host-gated action is added, pick the policy deliberately rather
than copying whichever call site is closest — the two read very differently
in `host.ts` for exactly this reason.

## Actions that are deliberately not host-gated

`game:retry-ai-turn` uses neither policy. Any connection in the game may ask
for a stuck AI turn to be retried. A retry asks the AI to play the
move it was already due to play; it changes no seat and discards no history,
so gating it on host status would only leave a game stuck when the host is
away.

## Test coverage

Host resolution sits behind a `HostStore` port in `host.ts`: Supabase in
production (no host at all when identity is disabled, which is the mode the
UI-smoke suite runs in), an in-memory store in tests. `test/table-actions.test.ts`
exercises both policies through it: restarting makes the first requester host
and refuses everyone else (opportunistic), and force-release succeeds only for
an already-established host (strict).

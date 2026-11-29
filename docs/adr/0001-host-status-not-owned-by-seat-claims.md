# Host status is not owned by the seat-claims module

Status: superseded. Seat claims and hosts were removed: a seat belongs to
its holder for the life of the game and anyone seated may restart it
(`backend/src/session/seat-holders.ts`).

When extracting `backend/src/identity/seat-claims.ts`, we found that "who is
the host of a game" (`socket.ts`'s `hostUserIdByGameId` cache, wrapping
`supabase-identity.ts`'s `getGameHostUserId`/`ensureGameHostUserId`) has the
exact same shape of duplication as seat claims: `socket.ts` keeps its own
read-through cache over a persisted identity lookup. `game:release-seat`'s
force-release check depends on host status.

We deliberately kept host resolution out of `seat-claims.ts` rather than
folding it in. Host and Seat Claim are different domain concepts (see
`CONTEXT.md`) even though both happen to be identity lookups cached the same
sloppy way today — a host may or may not also hold a seat claim. Callers that
need a force-release authorization decision resolve host status themselves
and call `seat-claims.ts` without a host parameter at all, since by the time
`force: true` reaches it, the caller has already verified the requester is
the host.

The identical host-caching duplication is a real, separate deepening
candidate — not addressed here to keep this refactor to one concept.

# Supabase schema-fallback retry stays inline at each call site

Status: obsolete since 2026-11-01. `supabase-autosave.ts` and its schema fallbacks were deleted when online games moved to the `anycard` schema (`backend/src/persistence/online-saves.ts`).

`backend/src/persistence/supabase-autosave.ts` has three places that probe
or retry against a possibly-missing Supabase column (`runAutosaveSchemaPreflight`,
`fetchPersistedGamesFromSupabase`, and the autosave write path's upsert
retry), all using the shared error predicates (`isMissingRoomTypeColumnError`,
`isMissingFinishedAtColumnError`, `isMissingSnapshotsTableError`). An
architecture review flagged the three retry blocks themselves as duplicated
and proposed a single `withColumnFallback(query, columnName)` helper.

Applying the deletion test to that helper: the three sites aren't actually
the same shape.

- The preflight probes capability via two chained `SELECT`s and also
  distinguishes "missing table" from "missing column" — a one-time capability
  check, not a request-scoped retry.
- The read path retries a `SELECT` without the column.
- The write path retries an `UPSERT` without the column, **and** mutates
  `supportsRoomTypeColumn`/`supportsFinishedAtColumn` (closure state shared
  with every future write) so the probe isn't repeated on every save.

A generic helper would need a query-builder callback, a column-stripper, and
an optional flag-mutation callback to cover all three — more interface than
the ~10 lines it would replace at each site. Deleting such a helper would not
concentrate complexity anywhere; it would relocate it into a more convoluted
generic signature. The actually-shared part — the error predicates — is
already factored out and reused.

Decision: leave the three retry blocks inline. Don't re-propose a unifying
`withColumnFallback` helper without a new call site that changes this
calculus (e.g. a fourth place needing the same shape of fallback).

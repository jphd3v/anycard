# Saves are versioned, not migrated

Status: accepted for data from before 2026-11-01; [ADR 0006](0006-games-are-kept-and-replayed.md) replaces it for games played since.

AnyCard has no player data worth carrying forward, and supporting old formats would cost more than it gives while the engine, bots and saves are being reshaped. Existing hosted games, saves, profiles and accounts may be discarded, and ordinary releases do not promise to keep them.

Every save records its format version and the rules id. A reader refuses any version it does not know. The app then discards that save with a visible message rather than failing silently or pretending to restore it. There are no migrations, converters or archive formats for old saves.

AnyCard owns its database schema, migrations and configuration. It depends on no other application's schema, functions or credentials, so it installs the same way on a standalone or shared Supabase project.

Revisit this decision once real players keep games they would miss. Preserving data from then on means adding migrations and fixtures, not undoing the version field.

[ADR 0004](0004-no-shared-schema-fallback-helper.md) is obsolete once the fresh schema replaces the existing tables and the fallbacks are deleted.

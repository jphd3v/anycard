-- Online games are saved in anycard.games now; the old event-log snapshots are not read by any
-- server version from here on, and games from before the anycard schema are discarded (ADR 0005).
drop table if exists public.game_snapshots; -- breaking-ok: replaced by anycard.games; old games are not kept

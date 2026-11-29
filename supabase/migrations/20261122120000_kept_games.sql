-- Full records of online games that replay only in part (docs/adr/0006). When the current rules
-- refuse a saved move, the server copies the record here before it saves the shorter game over
-- anycard.games. The server only adds rows: it may read and insert, never update or delete.

create table anycard.kept_games (
  id bigint generated always as identity primary key,
  game_id text not null,
  kept_at timestamptz not null default now(),
  save jsonb not null
);
create index kept_games_game_idx on anycard.kept_games (game_id);

alter table anycard.kept_games enable row level security;

grant select, insert on anycard.kept_games to service_role;

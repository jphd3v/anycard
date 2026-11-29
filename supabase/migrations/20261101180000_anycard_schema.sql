-- AnyCard's own schema: the family's members and their online games.
--
-- Only the game server reads and writes it, with the project's secret key (service_role); phones
-- talk to the server, never to these tables. Joining needs the family code, which lives in the
-- server's configuration, so the database holds no code. Expose the schema to the Data API
-- (Project Settings, Data API, Exposed schemas: anycard) so the server's client can reach it.

create schema if not exists anycard;

-- A family member: a signed-in account that joined with the family code.
create table anycard.players (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 24),
  last_seen_at timestamptz,
  created_at timestamptz not null default now()
);
-- Names tell family members apart, ignoring case and surrounding spaces.
create unique index players_name_key on anycard.players (lower(btrim(name))); -- compatible: new, empty table

-- An online game, kept for good: its minimal save (seed, bots and moves, docs/adr/0006), replayed
-- by whichever server version loads it.
create table anycard.games (
  id text primary key,
  rules_id text not null,
  save jsonb not null,
  finished boolean not null default false,
  created_at timestamptz not null default now(),
  saved_at timestamptz not null default now()
);

-- Which member sits in which seat, so a member finds their games.
create table anycard.game_players (
  game_id text not null references anycard.games (id) on delete cascade,
  seat_id text not null,
  player_id uuid not null references anycard.players (id) on delete cascade,
  primary key (game_id, seat_id)
);
create index game_players_player_idx on anycard.game_players (player_id);

alter table anycard.players enable row level security;
alter table anycard.games enable row level security;
alter table anycard.game_players enable row level security;

revoke all on schema anycard from anon, authenticated; -- compatible: new schema nobody used
revoke all on all tables in schema anycard from anon, authenticated; -- compatible: new tables nobody used
grant usage on schema anycard to service_role;
grant select, insert, update, delete on all tables in schema anycard to service_role;

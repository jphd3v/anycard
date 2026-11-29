-- AnyCard's seat claims, room hosts and avatars move from public into its own schema, so the
-- project's public schema holds nothing of AnyCard's and these generic names cannot meet another
-- app's. Indexes, row-level security and grants move with each table; service_role already has
-- usage on anycard. Deploy the server that reads anycard.* together with this migration: a
-- server still reading public.* loses its seat claims until it is updated.

alter table public.seat_claims set schema anycard; -- compatible: deployed together with the server reading anycard.seat_claims
alter table public.game_hosts set schema anycard; -- compatible: deployed together with the server reading anycard.game_hosts
alter table public.user_profiles set schema anycard; -- compatible: deployed together with the server reading anycard.user_profiles

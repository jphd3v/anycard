-- Seats belong to whoever sat there for the life of the game, saved beside the game in
-- anycard.game_players; seat claims (with their expiry), room hosts and emoji avatars are gone
-- (issue #16, finishing #15). Members keep the seats they hold in saved games: each claim on a
-- saved game becomes that game's seat record before the tables are dropped. Deploy the server
-- that reads game_players first; it no longer reads these tables.

insert into anycard.game_players (game_id, seat_id, player_id)
select claim.game_id, claim.seat_id, claim.owner_user_id
from anycard.seat_claims claim
join anycard.games game on game.id = claim.game_id
join anycard.players player on player.id = claim.owner_user_id
on conflict (game_id, seat_id) do nothing;

drop table anycard.seat_claims; -- breaking-ok: the server stopped reading it; members' seats in saved games were copied to game_players above
drop table anycard.game_hosts; -- breaking-ok: there are no hosts any more; anyone seated may restart a game
drop table anycard.user_profiles; -- breaking-ok: emoji avatars were dropped; a seat shows the member's initial

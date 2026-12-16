# Games are kept and replayed, never discarded

Status: accepted. Replaces [ADR 0005](0005-versioned-saves-without-migration.md) for games played from now on.

Every game a player plays must survive, finished or not, on the device and on the server. Losing a game is worse than any cost of keeping it.

A saved game holds only what replays it: the rules id, the seed, the seats the bots play and the moves in engine card ids (`SavedGameSchema` in `shared/schemas.ts`, format 1). Restoring creates the seeded start and replays the moves through the current rules (`backend/src/session/saved-games.ts`). Engine events, views and labels are rebuilt, so their shapes may change freely between versions. The engine's own diagnostics, such as `fatal-error` events, are not moves and are not kept.

A save is never deleted or overwritten by a version that cannot use it in full:

- **A move the current rules refuse:** the full record is copied aside, the game continues from the last move that replays, and the player is told.
- **A format this version does not know:** the record stays as it is and the player is told to update the app.

A change to the save format or to the rules that would make old moves replay differently needs a migration or a rules version kept for old games, with fixtures. Players remove games themselves; nothing is removed automatically.

Data from before this decision (the old hosted games, saves and accounts) may still be discarded, as ADR 0005 says.

## Breaks the owner chose

Fixing a rule sometimes means old games of that game no longer replay the same. When the owner decides that old games of a game may break, the change re-records its save fixture and adds a dated line here, `- YYYY-MM-DD <rulesId>: what changed`. The guard (`scripts/check-guards.mjs`) allows a changed or deleted fixture only for a game the same change adds a line for. A game whose replay fails keeps the copy-aside behaviour above.

- 2026-12-08 cribbage: after a go, the opponent of the player who played last leads, as the rules say.
- 2026-12-08 skruuvi: a match holds one Bolshevik set; old moves replay unchanged and the saved final state gains `bolshevikSetPlayed`.
- 2026-12-08 pinnacola: play goes S, W, N, E so partners alternate, and level totals at 1000 tie; old deals replay in a different order.
- 2026-12-08 golf: the turn that empties the stock ends the hand; old hands that played on past an empty stock stop there.
- 2026-12-09 canasta: the cards that took the discard pile stay in their meld; old moves replay unchanged and the saved final state gains `pileTakeMeldCardIds`.
- 2026-12-09 skruuvi: the doubling partner's signal binds only the opening lead, so later leads in another suit cost nothing; old deals with such a lead score 5 more.
- 2026-12-11 canasta: a side that has not melded takes the discard pile, or starts a meld, only if the cards it can lay down as melds this turn reach its first-meld minimum; old moves that started a first meld it could not complete are refused.
- 2026-12-12 ristiseiska: a pass takes no card from the next hand, the 5 waits for the 8 of its suit, and the Ace goes on once its suit reaches the 2 or the King; old games with a pass or an early 5 are refused.
- 2026-12-12 katko: every hand is dealt from the whole pack, gathered and shuffled from the seed and the deal number; old matches past the first hand deal different cards.
- 2026-12-12 bridge: a game no longer erases below-the-line points from the totals, the higher total wins the rubber (equal totals tie), and honours score; old deals replay with honours scored and a rulesState gaining `belowTotalNS`/`belowTotalEW` and `contract.honours`.
- 2026-12-12 marjapussi: Pagat's main rules: game points (2 for trumps, 1 per later marriage, last trick and card majority), exactly 10 to win (over 10 drops to 7, no tricks drops to 0), trumps fixed by the first marriage, one declaration attempt after winning a trick with the partner and half-marriage asks, must beat the highest card, a seeded first dealer; old games deal a different first leader and do not replay.
- 2026-12-12 durak: a game ends only when a bout ends (beating the last attack with the last card while the attacker is out is a draw), the defender who gives up waits for the attacker's extra cards before taking, and the six of trumps may be exchanged for the face-up trump; old games replay differently from the first take or emptied hand.
- 2026-12-12 shithead: a turn begun with hand cards never goes on to face-up cards, a player may pick up the pile with a chosen face-up card even when it could be played, and the starter is found rank by rank checking face-up cards before hands; old games may start with another player or end a turn earlier.
- 2026-12-12 scopa: a game runs over hands until someone has 11 or more points and more than the other, the deal alternates, the player chooses among several possible captures and a player missing a suit has no primiera; old single-hand games replay differently and their moves are refused where a choice is now asked.
- 2026-12-12 skruuvi: no Bolshevik sets; the defenders' exchange depends on the main players' first bid; no fines for packet order or the opening lead. Old Bolshevik deals no longer replay, old deals with a fine score without it, and the saved state loses the Bolshevik, penalty and signal fields.
- 2026-12-12 canasta: the first dealer is drawn from the seed, so old games deal from another seat and their moves are refused; a red three drawn as the last stock card ends the hand, an empty stock forces only an unfrozen pile take onto a meld of the side, and going out concealed is judged per player.
- 2026-12-12 pinnacola: the match runs to 1500, not 1000, and the pinnacolone is the clean ace-to-ace run of 14 that closes the hand when melded; old matches that ended at 1000 go on, and an old 13-card ace-to-king run no longer wins.
- 2026-12-12 gin-rummy: the first dealer is drawn from the seed, the hand's winner deals the next, and gin, undercut and box bonuses are 20, 10 and 20 with only the game bonus doubled on a shutout; old games replay with a different dealer and different scores.
- 2026-12-12 cribbage: the first dealer is cut for from the seed instead of always P1; old games whose seed picks P2 replay with the other seat dealing.
- 2026-12-12 joker: the card turned up for trumps in a 1-8 card hand lies on a public trump-card pile instead of staying in the deck; old moves replay unchanged and the saved final state gains the trump-card pile.
- 2026-12-12 burraco: four players in two partnerships (S/N against W/E) with team melds, one pozzetto per team picked up after the partner's discard, team scores, a stalemate end, and a first dealer drawn from the seed; old two-player saves no longer replay.
- 2026-12-13 gin-rummy: the recorded save is played again for 300 moves over five deals; the one before had stopped in the first deal, so nothing checked a following deal.
- 2026-12-13 skruuvi: partners sit opposite in every set and the players change places between sets (North stays, the others move one place clockwise), so play from deal 9 goes round in another order and the deal after a set passes to another dealer; old games past deal 8 are refused from their first move in deal 9. The recorded save ends in deal 3 and still replays.
- 2026-12-13 kasino: a card that can take more than one set waits on the capture place while its player picks the table cards it takes, then presses Take, instead of taking the most cards automatically; old games replay up to the first such capture and then stop.
- 2026-12-13 ristiseiska: whoever plays the 2 or King that finishes the first end of a suit chooses which end its Ace goes on, and the Ace waits for that end; old games are refused after the first such card, which now asks for the choice.
- 2026-12-13 pinnacola: the main rules of the Italian Wikipedia article, not its variants: 13 cards each, jokers the only wild cards (worth 25), black twos ordinary, closing only with a pinnacola and a poker on the team's side, a tris of jokers, and jokers won from the opponents' melds; old games deal 13 instead of 19 cards and do not replay.
- 2026-12-16 kasino: a capture takes the most cards automatically again, as before 2026-12-13, so a card never waits on the capture place for its player to pick; games saved since then replay up to their first such pick and then stop.

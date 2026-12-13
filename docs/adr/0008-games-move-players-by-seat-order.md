# Games move players by giving a seat order, not by moving people between seats

Status: accepted.

Skruuvi's partners always sit opposite, and between its three sets of 8 deals the players change places so that each partners every other player for one set. The engine had no way to show a player at another place: the table draws each seat where the layout file puts its hand.

We considered two ways to move a player:

1. **Move the people.** Seats keep their places on the table; at a set boundary the engine moves the occupants (seat holders, bots, connections) to other seat ids, and the rules carry each person's score from seat to seat. **Seating**, the seat holders saved with online games, the game session's seat id, take-back and replay would all have to follow an event in the log, and a seat's hand would change owner mid-game.
2. **Move the places.** Seat ids stay with the players for the whole game. The rule module says where each seat sits now, as the seats' clockwise order round the table, and the table draws the seats in that order.

We chose the second. A seat id is a player for the whole game, so hands stay hidden as before, scores need no transfer, and take-back, replay and saves are plain event replay. Seating and the session layer do not change.

The mechanism is one optional public hook, `deriveSeatOrderForView(state)`, giving `GameView.seatOrder`. The view projection drops an order that does not name exactly the game's seats. The frontend swaps the seats' piles between the layout's seat zones (`frontend/src/table/reseatLayout.ts`) before it turns the layout for the viewer: the first seat in the order keeps its zone and the others follow clockwise, piles paired in the order each seat owns them. A game without the hook, or one whose seats own different numbers of piles, keeps the layout file's places.

The rule module keeps its own turn order in step with the order it reports, and announces the change itself. Seat names are the game's own: Skruuvi's still name the places of the first set.

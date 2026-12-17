# The engine resolves consequences; players make choices

Status: accepted.

The engine used to support an LLM player, which needed every turn spelled out
as a short list of moves it could not get wrong. When it was removed, the
question was which automation and checks still earn their place, and whether
the games share one idea of what the engine does for a player and what the
player decides.

We looked at every game's automation:

| Game        | The engine does                                                                        | The player decides                                     |
| ----------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Canasta     | lays down red threes and replaces them; taking the discard pile lays its top card down | drawing or taking, every meld and addition, discarding |
| Burraco     | gives a player who runs out of cards the team's pozzetto                               | drawing or taking, every meld, discarding              |
| Pinnacola   | enforces that a card taken from the pozzo, or a replaced joker, is melded at once      | drawing or taking, every meld, discarding              |
| Gin rummy   | starts the layoff phase after a knock                                                  | knocking, every layoff                                 |
| Scopa       | captures when the played card can (capturing is compulsory)                            | which card to play, and which capture when several fit |
| Kasino      | takes the capture with the most cards                                                  | which card to play, capturing or trailing              |
| Trick games | collects each trick to its winner                                                      | bids and cards                                         |

We chose this rule for every game:

1. **The engine resolves consequences.** Once a player has made a move, the
   engine carries out everything the rules then require: replacing a red
   three, collecting a trick, handing over a pozzetto, scoring a hand, starting the next phase. These
   have no alternative, so asking would only add taps.
2. **The player makes choices.** Where the rules give the player real
   alternatives (which cards to meld, whether to knock, trail or capture),
   the engine never picks one silently. The move carries the choice, by its
   destination pile or an action button (ARCHITECTURE section 14).
3. **A game may settle a minor choice for the player** when asking would cost
   a step on most turns and the choice rarely matters, and its rules text
   says so. Kasino takes the capture with the most cards: the rules (Pagat)
   allow leaving sets behind, but a version that asked on every capture was
   harder to follow than it was worth. Bots get the same automatic capture,
   so the game stays fair.

What stays from the LLM era, because the deterministic bots and the table
still need it:

- `validate` is the one source of truth; a game lists its legal moves by
  generating candidates and keeping those `validate` accepts.
- Bot candidates have opaque ids (`c0`, `c1`, …), the refused-move fallback
  to the next candidate, and the fatal AI error when no candidate is
  accepted. These keep a table from stalling.

One habit was a real cost: using the bot's short list of moves as the
person's list, so the table did not mark every legal card (Canasta's fourth
natural, a second wild). A game whose bot considers fewer moves than a
person may make gives the person's list through `listLegalIntentsForView`.

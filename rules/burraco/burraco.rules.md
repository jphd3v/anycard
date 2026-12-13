## Overview

Burraco is an Italian rummy game for four players in two fixed partnerships: South and North play against West and East, partners sitting opposite. It uses two 54-card decks (jokers included). Partners meld together, take their team's pozzetto, build at least one burraco (a meld of 7 or more cards) and close hands, until a team has more than 2000 points. It follows the [rules on Pagat.com](https://www.pagat.com/rummy/burraco.html).

## Setup

- **Deck**: 108 cards (two standard 52-card decks plus 4 jokers).
- **Players**: 4 players in two teams, S and N against W and E.
- **Card values**:
  - Joker: 30
  - 2: 20
  - A: 15
  - K, Q, J, 10, 9, 8: 10
  - 7, 6, 5, 4, 3: 5
- **Dealer**: chosen at random for the first hand; the deal then passes to the left.
- **Deal**:
  - Each player receives 11 cards.
  - Two face-down pozzetti of 11 cards each are set aside.
  - One card is turned face up to start the discard pile.
  - The remaining 41 cards are the face-down draw pile.
- The player to the dealer's left begins, and play goes clockwise.

## Turn Structure

Each turn has three steps:

1. **Draw**:
   - Draw the top card from the deck, or
   - take the whole discard pile.
2. **Meld (optional)**:
   - Meld new combinations from hand onto your team's side of the table.
   - Add cards to any of your team's melds, whether you or your partner began them. You can never add to the other team's melds.
3. **Discard**:
   - Discard exactly one card to end the turn.
   - If you took a discard pile of a single card, you may not discard that same card this turn.

## Core Mechanics

### Meld types

- **Set (combinazione)**: 3+ cards of the same rank (3 through A).
  - At most one wild card (2 or Joker), so a set has at most 9 cards.
  - A team cannot have two separate sets of the same rank.
- **Sequence (sequenza)**: 3+ consecutive cards in one suit.
  - Order supports A-2-3-...-K-A (ace low or high, not both in one sequence).
  - At most one wild card in the sequence.
  - A 2 of the sequence suit may be natural.

### Wild cards

- Jokers are always wild.
- Twos can be wild, or natural only inside same-suit sequences.
- A sequence can contain at most one wild card.
- A wild card in a sequence can be replaced only by the exact natural card it currently represents.
- A wild card at an end of a sequence, including one just replaced, may stand for the card at either end when the sequence is extended: 6-7 with a wild takes a 4, 5, 8 or 9.
- A natural 2 at the low end of a sequence may turn wild to add a card at the top: 2-3-4-5-6-7 takes a 9, and the 8 later puts the 2 back in its place.
- A completed 13-card natural sequence may keep one attached wild card as a 14th card.

### Burraco

A meld of 7 or more cards is a burraco:

- **Clean burraco** (no wild card): +200 bonus
- **Dirty burraco** (includes wild card): +100 bonus
- Visual marker: a dirty burraco shows one sideways card, a clean burraco shows two sideways cards.

### Pozzetto

Each team takes one pozzetto: the first player of a team to run out of cards takes it. The other pozzetto goes to the first player of the other team who runs out.

- If the player melds all their cards, they take the pozzetto at once and go on with their turn.
- If the player discards their last card, the pozzetto waits face down. They pick it up after their partner has discarded, and play it as their hand at their next turn.

## End of a Hand

- **Closing**: a player closes (goes out) by melding all but one card and discarding that last card. The team must already have taken its pozzetto and have at least one burraco on the table, and the last card may not be wild. You cannot close by melding all your cards.
- **Draw pile**: when a player draws the third-last card of the draw pile, the hand ends after that player's discard.
- **Stalemate**: if the discard pile holds just one card and all four players in a row take it and discard another card, the hand ends.

## Scoring and Winning

At the end of a hand, each team scores:

- `+` value of the cards in its melds
- `+` burraco bonuses
- `+100` for closing (not when the hand ends at the draw pile or in a stalemate)
- `-` value of the cards still in both partners' hands
- `-100` if the team has not taken its pozzetto
- a pozzetto still waiting to be picked up counts as taken, and its cards count as cards in hand

The match ends when a team has more than 2000 total points. The higher total wins; level totals are a tie.

## Game Strategy

- Delay large discard-pile pickups unless the resulting hand can be shaped quickly into melds.
- Build one clean 7+ meld early with your partner to unlock a reliable closing path.
- Plan the pozzetto transition so neither partner stalls with an unplayable final card.

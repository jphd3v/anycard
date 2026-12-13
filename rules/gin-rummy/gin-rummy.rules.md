## Overview

Two-player Gin Rummy using a standard 52-card deck, based on the [rules on Pagat.com](https://www.pagat.com/rummy/ginrummy.html). Players draw and discard to create melds while minimizing deadwood (unmatched cards). A full match is played to 100 points across multiple hands.

## Setup

- **Deck**: Standard 52-card deck (A, 2, 3, 4, 5, 6, 7, 8, 9, 10, J, Q, K in clubs ♣️, diamonds ♦️, hearts ♥️, spades ♠️).
- **Ranking**: For runs, Ace is low only (A-2-3). Ranks are: A 2 3 4 5 6 7 8 9 10 J Q K.
- **Dealing**: 10 cards to each player. One card is turned face-up (the "upcard") to start the discard pile.
- **First Deal**: The first dealer is chosen at random, as if both players drew a card and the lower card dealt. Thereafter, the winner of each hand deals the next.
- **Shared Piles**: `discard` pile (face-up), `deck` pile (face-down stock).

## Turn Structure

### The Start of a Hand

The first turn has a special sequence regarding the initial upcard:

1. **Non-dealer** has the first option to take the upcard. If they take it, they must discard to end their turn.
2. If the non-dealer passes, the **dealer** may take the upcard.
3. If both pass, the **non-dealer** draws the top card from the deck and the game continues normally.

### Normal Turns

Each turn follows a two-phase sequence:

**Phase 1: Draw**
You must start your turn by drawing one card:

- **Draw from deck**: Take the top card from the face-down stock.
- **Take discard**: Take the top card from the discard pile (except on the very first turn if you just passed as dealer).
  _Note: If you draw from the discard pile, you cannot discard that same card in the same turn._

**Phase 2: Meld & Discard**
After drawing, you may arrange your melds by moving cards from your hand into your meld piles. When you are ready, discard one card to end your turn. If you have laid down melds, the discard attempts to end the hand:

- **Discard (no melds)**: End your turn normally by placing a card on the discard pile.
- **Knock (melds laid down)**: If your deadwood points are 10 or less (after discarding), the hand ends as a Knock.
- **Gin (melds laid down)**: If you have 0 deadwood points (after discarding), the hand ends as Gin.

If your melds are invalid or your deadwood is too high, the discard is rejected and you must adjust your melds before trying again.

**Meld visibility**: Meld piles are always face-up for both players. You may freely rearrange your melds during your turn, including taking cards back into your hand. You may only start laying down melds when your hand is already eligible to knock.

## Knocking, Gin & Laying Off

### Gin (Perfect Hand)

- **Requirement**: Exactly 0 deadwood points.
- **Scoring**: Knocker scores a 20-point bonus plus the opponent's total deadwood.
- **Layoff**: The opponent cannot lay off cards against a Gin.

### Knock (Good Hand)

- **Requirement**: 10 or fewer deadwood points.
- **Layoff**: The opponent may lay off their own deadwood cards onto the knocker's melds (e.g., adding a 4th King to the knocker's set of three Kings). Layoffs are manual: move cards from your hand onto the knocker's meld piles, and you may also lay down your own melds. Press **Finish** to end the layoff whenever you are done (you can finish early if you miss something).
- **Scoring**:
  - If the knocker's deadwood is less than the opponent's (after layoffs), the knocker scores the difference.
  - **Undercut**: If the opponent has equal or less deadwood than the knocker, the opponent scores the difference plus a 10-point bonus.

### Deadwood Calculation

- **Card values**: Ace = 1, 2-10 = face value, J/Q/K = 10.
- **Melds**:
  - **Sets**: 3 or 4 cards of the same rank.
  - **Runs**: 3 or more cards in sequence of the same suit (Ace is low).

### Blocked Hand

The player who draws the third-last card of the deck may not knock: they discard, and with only 2 cards left and no one having knocked, the hand is cancelled and no points are awarded. The same dealer deals again.

## Match Scoring

A match ends when a player reaches **100 points**.

### Bonuses

- **Game Bonus**: 100 points for winning the match.
- **Box Bonus**: 20 points for every hand won during the match. Box bonuses do not count towards the 100 points.
- **Shutout**: If the loser scored no points in the match, the Game Bonus is 200 instead of 100. Box bonuses are not doubled.

## Game Strategy

- **Early Knocking**: Knocking early can catch an opponent with high-value deadwood.
- **Holding for Gin**: If your deadwood is very low, it might be worth waiting for Gin to avoid being undercut.
- **Discard Tracking**: Watch what your opponent takes from the discard pile to avoid giving them the cards they need.

## Overview

Burraco is a rummy-family game played here as a fixed two-player match with two 54-card decks (including jokers). The objective is to build melds, take a pozzetto, create at least one burraco (7+ card meld), and close hands to reach more than 2000 points.

## Setup

- **Deck**: 108 cards (two standard 52-card decks plus 4 jokers).
- **Players**: 2 players (P1 vs P2).
- **Card values**:
  - Joker: 30
  - 2: 20
  - A: 15
  - K, Q, J, 10, 9, 8: 10
  - 7, 6, 5, 4, 3: 5
- **Deal**:
  - Each player receives 11 cards.
  - Two face-down pozzetti of 11 cards are prepared.
  - One card is turned face up to start the discard pile.
  - The remainder is the face-down draw pile.

## Turn Structure

Each turn has three steps:

1. **Draw**:
   - Draw the top card from the deck, or
   - Take the whole discard pile.
2. **Meld (optional)**:
   - Meld new combinations from hand.
   - Add cards to the player’s own existing melds.
3. **Discard**:
   - Discard exactly one card to end the turn.

## Core Mechanics

### Meld types

- **Set (combinazione)**: 3+ cards of the same rank (3 through A).
  - At most one wild card (2 or Joker).
  - A player cannot have two separate sets of the same rank.
- **Sequence (sequenza)**: 3+ consecutive cards in one suit.
  - Order supports A-2-3-...-K-A (ace low or high, not both in one sequence).
  - At most one wild card in the sequence.
  - A 2 of the sequence suit may be natural.

### Wild cards

- Jokers are always wild.
- Twos can be wild, or natural only inside same-suit sequences.
- A sequence can contain at most one wild card.
- A wild card in a sequence can be replaced only by the exact natural card it currently represents.
- After replacement, the wild card may be moved within that sequence; if it is at an end, it may represent only an Ace or King.
- A completed 13-card natural sequence may keep one attached wild card as a 14th card.

### Burraco

A meld of 7 or more cards is a burraco:

- **Clean burraco** (no wild card): +200 bonus
- **Dirty burraco** (includes wild card): +100 bonus
- Visual marker: a dirty burraco shows one sideways card, a clean burraco shows two sideways cards.

### Pozzetto

A player who empties their hand for the first time takes a pozzetto.

- If the player melds all cards before discarding, the pozzetto is taken immediately and play continues.
- If the player discards their last card, the pozzetto is taken for the next turn.

## Scoring and Winning

At hand end, each player scores:

- `+` value of cards in their melds
- `+` burraco bonuses
- `+100` for closing (going out)
- `-` value of cards still in hand
- `-100` if pozzetto was never taken

Closing (going out) requires:

- at least one burraco,
- pozzetto already taken,
- final discard is not a wild card.

A hand also ends when a player draws the third-last card of the deck: after that player discards, the hand ends immediately.

The match ends when a player exceeds 2000 total points. Higher total wins; level totals are a tie.

## Game Strategy

- Delay large discard-pile pickups unless the resulting hand can be shaped quickly into melds.
- Prioritize building one clean 7+ meld early to unlock a reliable closing path.
- Plan the pozzetto transition so the hand does not stall with an unplayable final card.

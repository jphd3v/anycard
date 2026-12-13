## Overview

Finnish-style Casino (**Kasino**) for 2 players using a standard 52-card deck, based on [rules on Pagat.com](https://www.pagat.com/fishing/nordic_casino.html#finland). Players capture table cards whose values match or sum to the card played. Clearing the table earns a bonus point (**mökki**). The game is a race to 16 points.

## Setup

- **Deck**: Standard 52-card deck.
- **Players**: 2 players.
- **Dealing**: 4 cards are dealt to each player, and 4 face-up cards are dealt to the table for the first deal of the hand.
- **Re-dealing**: When hands are empty, another 4 cards are dealt to each player (no new cards to the table) until the deck is exhausted.

## Capture Values

Cards have different values depending on whether they are on the table or played from the hand:

| Card                   | Value on Table | Value from Hand |
| :--------------------- | :------------- | :-------------- |
| **Ace**                | 1              | **14**          |
| **10♦️ (Big Kasino)**  | 10             | **16**          |
| **2♠️ (Small Kasino)** | 2              | **15**          |
| **King**               | 13             | 13              |
| **Queen**              | 12             | 12              |
| **Jack**               | 11             | 11              |
| **10 - 3**             | Face value     | Face value      |

_Note: Because an Ace from hand is 14 and an Ace on the table is 1, you cannot capture a single Ace with another Ace._

## Turn Structure

Each turn consists of playing exactly one card from the hand.

### 1. Card Play

The player plays a card from their hand. They can choose to **Capture** or **Trail**: play the card to the **Capture** place beside the table to take cards with it, or to the table to leave it there.

### 2. Capture (Optional)

A played card can capture any number of cards or sets of cards from the table that match its **Hand Value**.

- **Rank Match**: Capture a card of the same table value (e.g., a King takes a King).
- **Sum Match**: Capture a set of cards that sum to the hand value (e.g., a 10 takes a 7 and a 3).
- **Multiple Captures**: You can capture multiple cards and sets in a single turn if they all individually match or sum to your played card's value.

**Choosing the capture**: If the card can take more than one set, pick the table cards it takes by moving them to **Capture**, then press **Take**. You may leave sets behind: Pagat says "it is legal and can sometimes be advantageous to leave behind some cards or sets that could have been captured". Once no other table card can join the cards picked, the capture is made at once; a card that can take only one set takes it straight away. Bots take the capture with the **most cards**, then the one with the most point cards (Aces, Kasinos and spades).

_Captures are not mandatory; you may choose to trail even if a capture is possible._

### 3. Trail

If no capture is made, the played card is placed face-up on the table and becomes available for future captures.

## Scoring

Points are awarded both immediately and at the end of the hand. The first player to reach **16 points** wins.

### Immediate Points

These points are awarded the moment the card is captured:

- **Each Ace**: 1 point.
- **10♦️ (Big Kasino)**: 2 points.
- **2♠️ (Small Kasino)**: 1 point.
- **Mökki (Sweep)**: 1 point for clearing the entire table.
  - _Mökkis cancel out_: Each mökki cancels one of the opponent's from the same hand, so only the difference scores. With 2 mökkis against 1, the player with 2 scores 1 point.
  - _Restrictions_: No mökki points are awarded during the last deal of a hand, or once either player has 10 or more points, counting the points already taken in this hand.

### End of Hand Points

These are tallied after all cards have been played:

- **Most cards**: 1 point (0 if tied).
- **Most spades**: 2 points (0 if tied).

### Last Capture

There is no extra point for the last capture. However, any cards remaining on the table after the final turn are collected by the player who made the last capture of the hand.

## Winning

The game ends immediately when a player reaches 16 points. If both players reach 16 in the same turn, the one with the higher score wins. If the scores are level, the player with more points from Aces and Kasinos in this hand wins, then the one with more spades, then the one with more cards. Only if all of these are level is another hand played.

## Game Strategy

- **The Big & Small Kasinos**: The 10♦️ (16) and 2♠️ (15) are your most powerful tools. Because their hand values are so high, they can often capture multiple sets of cards at once (e.g., a 10♦️ taking an 8+8, or a 9+7, or a 10+6).
- **Ace Flexibility**: While an Ace is worth 14 from your hand, it is only worth 1 on the table. You cannot use an Ace to take an Ace, so try to use your Ace to capture other combinations (like a 9 and a 5) to keep your Aces out of the opponent's reach.
- **Mökki Management**: Since mökkis cancel each other out, if your opponent has already cleared the table, you should prioritize getting a mökki of your own to "nullify" their bonus point.
- **The 10-Point Threshold**: Be aware that once you reach 10 points, you can no longer earn points from mökkis. At this stage, focus entirely on capturing Aces, the Kasinos, and securing the majority of Spades and cards.
- **End-Game Counting**: In the final deal, try to ensure you make the last capture. Even if it's a small pairing, it allows you to sweep up all remaining table cards, which often decides the "Most Cards" or "Most Spades" points.

# Table design

Status: agreed design direction. Layout capabilities described here require
implementation and verification; they are not additions to the current schema.
See [ARCHITECTURE.md](../ARCHITECTURE.md) for current behaviour and
[verification.md](agents/verification.md) for required checks.

## Target experience

AnyCard supports many card games through shared presentation and interaction.
The table should feel like a real card game: readable cards, meaningful groups,
restrained labels, and room to play. Use subtle depth and clear alignment.
Avoid plastic-looking controls, decorative frames and badges competing with cards.

The player should see their cards, understand what is happening, and find their
next action. Menus and messages support that experience. Phone, tablet and laptop
layouts must remain balanced in portrait and landscape.

## Common patterns

| Element                            | Presentation                                                                                                                                                                                                          |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Your hand                          | Overlapping row or shallow fan. Keep rank and suit indices readable and cards selectable. Tighten overlap before shrinking cards. Give oversized hands deliberate access to all cards.                                |
| Hidden hands                       | Compact backs or restrained counts near the seat. Preserve ownership and animation origins.                                                                                                                           |
| Exposed hands                      | Readable card groups, with usable selection targets when controlled by the viewer. Another seat's hand may need as much attention as the viewer's.                                                                    |
| Melds and sequences                | Distinct, aligned groups. Overlap within each group while preserving information needed to understand and extend it. Keep partnership melds identifiable as team areas.                                               |
| Shared play                        | A clear focus with meaningful relationships intact, including seat association where relevant. Preserve suit or other game-defined grouping.                                                                          |
| Stock, discard and completed piles | Compact stacks with the visible cards, counts and markers needed for play. Additional inspection must respect the game's visibility rules.                                                                            |
| Player information                 | Quiet names and a clear turn cue: a gold avatar, and a ring that spreads from it and fades every few seconds. Avoid lasting avatar rings, pill outlines and repeated turn labels.                                     |
| Game actions                       | Up to four as buttons in the turn bar; more open in a panel on the player's turn, with no button to open it. When they are all the player can do, the player's hand fades until one is chosen; the table stays clear. |

Every card that moves is seen to move: a dealt or played card flies from
where it was to where it lands, including a hidden hand kept out of sight at
its seat. A presentation that draws no cards for a pile (a count, a summary)
leaves its cards nowhere to fly to, and they fade where they began.
`test/ui-smoke/deal-animation.spec.ts` deals every game on a phone and a
laptop and fails on any such card.

## Composition and responsibility

Games describe meaningful groups, ownership and presentation needs through game
data and layouts. The shared frontend chooses size, spacing and arrangement for
the available space. Rules and hidden-information decisions stay in the engine.
Keep the shared frontend free of game-name conditionals.

Preserve useful information in existing layouts before adding configuration.
Introduce a capability only when concrete game states demonstrate that the
existing vocabulary cannot express a usable arrangement. Prefer a small reusable
composition choice over a general UI language or an independently implemented
screen for every game. Update architecture and schema documentation alongside
any implemented contract change. This direction does not relax new-game mode's
file restrictions.

Use these cases to establish what is needed:

- Canasta: growing partnership meld areas, distinct from individual seats, and
  a hand that can grow after taking the discard pile.
- Bridge: bidding, then an exposed dummy hand that declarer can play. Visibility
  and control differ from ordinary opponent hands.
- Burraco: multiple growing melds alongside stock, discard and reserve piles.
- Ristiseiska: a shared suit tableau whose grouping should survive reflow.
- A simpler game such as Gin Rummy: extra composition machinery must not crowd
  an otherwise straightforward table.

Current small-screen code in `roleArrangement.ts` regroups piles by role and
seat, placing each seat at the edge its layout zone gives it. A side seat's
face-up cards move to the band at the top, and another seat's face-up hand
takes the viewer's hand card size. Cards a team shares (a pile with a `team`)
stand under the partners' names ("West & East", "You & North"): on a phone on
its side the other team's stand level with yours on the side its seats sit,
each team taking half the width; on larger screens a team's zone is one boxed
area under the same names. Laid cards that wrap onto more rows than their area
holds get smaller, step by step during a deal, until every row shows; they
never scroll out of sight. `RoleTable.tsx` does not otherwise preserve the
game's zone composition, and `roleTableSizes.ts` sizes laid cards without
knowing the meld count. Treat these as limitations to investigate, not a
requirement to preserve that arrangement.

On larger screens the game's grid layout is kept, and its rows are sized to what
they hold rather than shared out evenly (`fitGridRows.ts`, used by
`useCardSizing.ts`). A row needs its tallest zone's cards plus what is drawn
around them: names, captions, seat pods and zone labels, measured from the
last render. The table takes the largest card at which every zone fits. Your
hand and a seat's grid of cards may be 1.25 times the table's cards. A zone of
several laid piles may wrap onto more rows with smaller cards of its own, down
to 0.6 times the table's. Score and bid widgets keep at least an even share of
the height, more if their content needs it. An open action panel reserves its
height under the middle cards. Height left over goes first to zones short of
their full size, then to seat grids, otherwise evenly to every row.

## Responsive behaviour

Keep seat order, group identity and ownership understandable across orientations.
Portrait and landscape may use different compositions. Larger screens should
gain readable spacing, not uniformly larger chrome.

Keep the cards centred. Hands, piles and the middle of the table sit on the
table's centre lines; seat pods, labels and counts move to the side and never
push a group of cards off-centre.

Allocate room for cards, labels, controls and messages together. Ordinary moves
should not shift unrelated groups. Recompose at deliberate transitions, such as
rotation or a phase change. Compress hidden hands, completed piles and secondary
information before sacrificing the active playing area.

When content cannot fit, choose an explicit overflow treatment that keeps every
needed card reachable. Evaluate its interaction cost in the actual game. Clipping,
unreadable indices and overlapping controls are failures, not overflow policies.

## Review before showing the owner

1. State the scope, affected files and acceptance criteria. For each UI item,
   present phone and laptop proposals before implementation, as required by the
   active UI work. An approval applies to its stated scope.
2. Exercise actual game states, including dealing, active play, a crowded late
   hand, messages and open menus as relevant. Pin seeds and move sequences where
   possible. Distinguish visual mockups from working interactions; do not combine
   incompatible states and present them as a tested screen.
3. Inspect phone, tablet and laptop captures in portrait and landscape
   for shared layout changes. Include the demanding cases above, long
   player names and the smallest supported viewport. For a local menu change,
   cover the relevant variants such as different sort choices and long titles.
4. Check clipping against ancestor containers as well as the viewport. Check
   unintended intersections between cards, player information, messages and
   controls. Intentional card overlap is expected. Verify readable card indices,
   reachable actions, touch targets and keyboard focus. Add agent-runnable
   regression checks for reproducible geometry failures; demonstrate that they
   fail before the fix and pass after it.
5. Inspect the rendered images at normal viewing size. Reject crowding,
   inconsistent alignment, excessive decoration and weak visual hierarchy even
   when geometry assertions pass. Fix visible defects before asking for review.
6. Show the owner phone and laptop screenshots before committing UI changes.
   Report which states and sizes were checked and which remain unverified.
   Run the required repository verification. Screenshot generation alone is not
   visual approval, and passing automated tests does not establish visual quality.

## Pending UI work

These items remain open. Design discussion and browser mockups do not complete
them. Track scope and progress in the issue tracker, not here.

- Menu navigation and disclosure indicators: use a consistent icon family,
  comfortable size, alignment and touch targets. Distinguish navigation from
  expanding a section through direction and state. Replace the tiny text
  chevrons and native Advanced options triangle with a coherent treatment;
  preserve keyboard operation and expanded-state semantics.
- In-game menu: meaningful Rules, Scores and Game log icons; plain sort labels
  that preserve each option's meaning; remove the redundant deck count; explain
  replay versus a fresh deal; separate Back to Home from its save reassurance.
  Match reassurance to actual persistence behaviour.
- Player information: simplify the busy pill and turn indication. Resolve
  clipping, callout collisions and crowding next to hands. The proposed nested
  gold rings and added Playing text were not accepted.
- Dealing message: use plain wording such as "Dealing... tap to skip" and place
  it without obscuring cards or competing with a turn prompt. Verify actual
  dealing and skip behaviour, including short landscape screens.
- Losing the connection is already plain (menu spec, section 6): an online
  table greys in place with "Reconnecting…" in the turn bar, and nothing
  covers Home. System messages (a missing game, an error) are one centred
  sheet with technical detail under Details; a table opening shows a few
  words on the baize and offers Back to Home when it takes long.
- Home: review tile height and the Continue presentation before choosing a change.
- Remaining tiny uppercase labels and hover-only cues: readable labels and
  usable touch feedback. Review larger-screen results explicitly.

The single tappable message and About sheet have existing implementation work;
inspect it rather than rebuilding those features. The table-composition work
does not cancel the menu and message fixes above. Keep changes incremental and
seek review for each concrete UI proposal.

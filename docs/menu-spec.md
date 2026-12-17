# Menus: acceptance spec

The menu specification: Home on the baize, a game sheet, a short in-game
sheet and one Settings screen. It fixes the behaviour of the menus that lead
to a game and of the in-game sheet; the table itself is out of scope.

Each item is done when the check under it passes. "Sheet" means a bottom sheet
on a phone held upright, and a dialog or side panel on larger screens and on
phones held sideways.

## 0. Welcome

A new player (no kept game, not signed in) sees a welcome once, on the
baize: the aces, "AnyCard", one line on what it is, and two ways in at the
bottom: **Play with my family** ("Sign in with your e-mail, then the family
code"), which opens sign-in, and **Just play** ("Against friendly bots, no
account needed"), which goes Home. "You can sign in later from Home." Where
sign-in can't work (a build without a server, or sign-in off) there is one
way in, **Start playing**. A link to a table never
shows the welcome. There is no splash screen beyond Android's own.

Checks: `test/ui-smoke/welcome.spec.ts`, from an empty browser.

## 1. Home

Order, top to bottom: the header, Your games, Online (online only), Games.
On a phone held upright that is one column. On a phone on its side and on
larger screens it is two panes, each scrolling on its own: Your games and
Online on the left with the footer under them, Games on the right.

- **Header.** A small gold-edged card with a spade, then "AnyCard", and at
  the right, who you are: signed in, a chip with your initial and the name
  the family knows you by, which opens Settings (account, family, playing).
  Signed out where sign-in works: nothing; the "Play with your family" card
  below is the one way in, and Settings has the same sign-in. Where sign-in
  can't work (a build without a server, or sign-in off): a Settings button.
  The connection status sits beside it (section 6).
- **Your games.** With any kept game: the games that can still be played,
  newest first, in two groups under small titles, "On this device" and
  "Online", each a row of cards that scroll sideways. A card shows the table as
  it was last seen (your cards, how many the others hold, what lies in the
  middle; drawn small from a few cards kept with the game, the same for every
  game), or the game's stock preview until the table has been seen, with its
  state on it (Your turn, Their turn, Waiting for N players), the name, and
  when it was last played; tapping it opens the table. Finished games and
  online ones that cannot be reached stay out of the cards. "All N" opens a
  list sheet with every kept game in the same two groups, newest first: name,
  state (Your turn, Their turn, Waiting, Finished, Not available now) and when
  it was last played. With no kept game the section is not shown, and Home
  starts at the games.
- **Removing games.** In the list sheet, each game on this device has a
  delete button, and its group a "Clear finished (N)" button; both ask first
  and then delete the game's save from the device. An online game is shared,
  so it can only leave this player's list, and only once no one can play it
  (finished, or no longer on the server): the server keeps it for the other
  players. An online game still in play has no remove button. When the last
  game goes, the sheet closes.
- **Online.** For a family member: a compact row "Around now" with
  who is online or was seen recently, then **Open tables** when any wait:
  each online table with a free seat, who is waiting and how many seats are
  open, and a Join button. Join sits the player in the table's first free
  seat. Signed out or without the family code, where sign-in works: one card
  "Play with your family" that says what the family code gives and opens
  sign-in. The section waits for the server
  to answer; while it cannot be reached, one card says "Offline. Trying
  again…" and that games against bots work as usual (section 6). In a build
  without a server the section is not shown. With sign-in off (local
  development), Open tables shows to everyone.
- **Games.** Every registered game except templates, each a text row with
  its name, number of players, type and a short line from the game's
  `meta.json` (copy reviewed for accuracy, not invented). The picture (a
  real table made by `npm run previews`) shows large on the game's sheet,
  not in the list. Each row has a star
  that marks the game a favorite (kept on the device, not with the account);
  starring never opens the sheet or moves the game. Once any game is starred,
  a "Favorites" chip with the count joins the filter chips and shows only the
  starred games; it is off again when the last star goes. On a screen with a
  pointer the star's frame lights up under it; starring pops the star once. Two groups of chips filter them: the number of players, and
  the type (`category` in `meta.json`: Trick-taking, Rummy, Capture,
  Shedding, Other). A chip toggles; one of each row may be on. The line under
  the chips says "N games", or with a filter on "Showing N of M games" and
  "Show all". The chips wrap onto as many rows as they need; on a phone they are one
  row that scrolls sideways, so the games start high on the screen. Home is
  calmer than a table: rows and cards answer a pointer by colour, never by
  moving, and the name in the header does not shimmer.
- **Footer.** Settings · Statistics · About, and one line with copyright,
  licence and version. The buttons wrap onto a second row when they do not
  fit.
- **Statistics.** A sheet with how the player's finished games went: Won,
  Lost and Tied counts for all games, one line each for On this device and
  Online, and one line per game, the most played first. A game counts when
  this browser sees it end with the player in a seat, once, as a win, loss
  or tie for that seat (a partner's win is the player's win). Results are
  kept on the device apart from the games, so deleting a game leaves its
  result counted. Games that ended before results were kept are not counted.
  With nothing counted yet, the sheet says so.

Checks: a Playwright test with saves in each state shows the right cards and
list labels; the list sheet lists all saves; with no saves there are no
cards; offline Home has no Online section; the filters narrow the list and
say how many games are shown; a game played to its end on the device shows
in Statistics.

## 2. A game's sheet

Opened by a tile. Content: name, players, the game's preview large, the
description and one **Play** button; no tabs and no seat drawing.

- **Play, for a family member** (or anyone with sign-in off): opens the table
  with the viewer in the first seat and the other seats open. The sheet says
  "Your family can join, or fill the seats with bots at the table." The
  family sees the table under Open tables. At the table the turn bar says
  "Waiting for N players" with one button, "Fill empty seats with bots"; the
  table deals by itself once its last seat is taken or filled. Before the
  deal, tapping an open seat's pod moves the viewer there, and the table
  turns so they sit at the bottom. There are no rooms, room ids or invitation
  links.
- **Play, for anyone else** (offline, signed out, not in the family): starts
  at the table with bots in every other seat and deals at once. The game
  runs on the device, also in a build with a server, and is kept there.
  While the server cannot be reached, a family member's Play does the same,
  and the sheet says "You're offline, so you'll play against bots on this
  device." While the app is still connecting, Play shows "Opening the
  table…" until the server says whether the player is in the family.
- **How to play** opens the rules over the sheet; closing them returns to the
  sheet. "Play a particular deal" (seed) stays, folded away at the bottom.

A link to a game the viewer has no seat in sits them in its first free seat,
or says every seat is taken and goes Home.

Checks: both starts tested end to end; the offline test starts without
sign-in; moving seats before the deal; rules return to the sheet.

## 3. Settings and return paths

One Settings screen, opened from Home (avatar) or from the in-game sheet.
Sections: Account (sign-in, family, sign out; on Home only, and only where
sign-in works or the player is signed in; opened over a table it is left
out, since signing in cannot change the game being played), Cards (the decks as pictures),
Playing (sounds, move cards by tapping or dragging, close messages by
themselves). The app has one look, the dark baize; there is no light theme. The viewer's seat is
always at the bottom of the table. About opens from Home's footer.

Every sheet and Settings is a layer over what opened it, with its own browser
history entry, so Back, the close button, Escape and a tap on the scrim all do
the same thing: close the top layer and return to its opener.

| Opened from          | Back / close returns to           |
| -------------------- | --------------------------------- |
| Home                 | Home                              |
| a game's sheet       | that game's sheet                 |
| the in-game sheet    | the in-game sheet, over the table |
| sign-in from a sheet | the sheet it came from            |

With no layer open: on Home, Android Back leaves the app as today; at the
table, Back goes to Home with the game kept (as Back to Home does); in the
pre-game menus, Back walks `#games` routes as `useMenuRoute` does now.

Checks: a test opens each row of the table and goes Back through browser
history; focus returns to the control that opened the layer.

## 4. In-game sheet

Keeps everything the current menu offers that a player uses:

- Rules, Scores, Game log (quick tiles).
- **Sort hand:** one control per hand the viewer owns that offers more than
  one sort, with the options and labels from that game's layout
  (`pileStyles.<pile>.sort`), titled by the hand when there are several. The
  choice is remembered as today. No fixed "suit / rank" set.
- Cards left in the stock (the stock count shown today), as one quiet line.
- **Play this hand again** and **Deal a new hand**, each behind a
  confirmation that says what happens: "Everyone goes back to the start of
  this hand, with the same cards" / "The current hand ends and new cards are
  dealt". With other people at the table, the confirmation says so, and the
  any seated player may do it.
- Settings (section 3).
- **Back to Home · the game is kept.** No confirmation.
- **Advanced options**, folded at the bottom as today: game id and seed with
  copy. Not behind a URL switch, so Android and the existing tests
  keep reaching them.

Checks: the table-menu test covers each item at phone, sideways phone and
laptop sizes; a game with two sortable hands shows two controls; both deal
actions show their confirmation and cancel leaves the game unchanged.

## 5. Sizes and accessibility

- Sheets scroll inside themselves, at most 90% of the screen height, with the
  title and close button fixed at the top; content clears the safe areas.
- Phones held sideways: sheets open as a side panel from the right instead of
  from the bottom.
- Larger screens: the in-game sheet is a side panel over the table with a
  scrim. It does not resize the table; play waits while the menu is open.
- Every sheet is a modal dialog named by its title, traps focus, closes on
  Escape and returns focus to its opener.
- Choices with one selected value (sort, move by, deck) are radio
  groups with the selected state exposed; toggles are switches.
- Touch targets at least 44 × 44 px, checked by a test that measures every
  button in each sheet at 360 × 740.
- The one (dark) palette passes the Lighthouse contrast audit.

Checks: the measuring test, an axe or Lighthouse accessibility pass on Home,
the game sheet, Settings and the in-game sheet, and screenshots at the six
`npm run shots` sizes.

## 6. Connection

Play never waits for a server that is not there. The game list comes with
the app, and nothing covers Home while the server is away.

- Home: beside the avatar, a quiet pulsing cloud while connecting and a red
  crossed-out cloud with "Offline" while the server cannot be reached. Online
  shows nothing. Either state shows only once it has lasted a moment, so a
  quick connect or a short drop shows nothing.
- An online table: after the same moment the cards grey and take no taps,
  and the turn bar says "Reconnecting…" with the crossed-out cloud in place
  of the prompt and the game's buttons. The menu, with Back to Home, stays
  usable. A game on the device never shows any of this.
- Words: "Offline", "Trying again…", "Reconnecting…". Server addresses and
  errors stay under Advanced options.

Checks: `test/ui-smoke/server-unreachable.spec.ts` opens the app with the
server out of reach and plays on the device, and has Play wait for a server
that answers late; `connection-state.spec.ts` drops the connection on Home,
in a game's sheet and at a table.

## Decisions

1. With people at the table and no hosts, any seated player may play a
   hand again or deal a new one. The confirmation says others are at the
   table.
2. A seat belongs to whoever sat there for the life of the game. Back
   to Home keeps it; there is no way to give it up for now. A person who
   holds a seat but is not connected shows as away at the table: their name
   and hand fade and a grey dot sits on their avatar.
3. At the table with nothing open, Android Back goes Home at once, with the
   game kept.

# AnyCard

AnyCard is a card table for a family, built on an engine designed for
implementing and playing almost any card game. Games are kept: a game you
leave stays where it was, and you pick it up later on the same phone or,
online, from any device.

## Preview

![Canasta on a laptop](docs/images/canasta-laptop.jpg)

<p>
  <img src="docs/images/canasta-phone.jpg" alt="Canasta on a phone" width="32%">
  <img src="docs/images/scopa-phone.jpg" alt="Scopa on a phone" width="32%">
  <img src="docs/images/gin-rummy-phone.jpg" alt="Gin Rummy on a phone" width="32%">
</p>

## Games

| Game          | Players | Kind         |
| ------------- | ------- | ------------ |
| Bridge        | 4       | Trick-taking |
| Briscola      | 2       | Trick-taking |
| Burraco       | 2       | Rummy        |
| Canasta       | 4       | Rummy        |
| Crazy Eights  | 2       | Shedding     |
| Cribbage      | 2       | Other        |
| Durak         | 2       | Shedding     |
| Gin Rummy     | 2       | Rummy        |
| Golf (4-card) | 2       | Other        |
| Joker         | 4       | Trick-taking |
| Kasino        | 2       | Capture      |
| Katko         | 2       | Trick-taking |
| Marjapussi    | 4       | Trick-taking |
| Pinnacola     | 4       | Rummy        |
| Ristiseiska   | 3       | Shedding     |
| Scopa         | 2       | Capture      |
| Shithead      | 3       | Shedding     |
| Skruuvi       | 4       | Trick-taking |

## Playing

- **Against bots, offline.** The Android app runs the engine on the phone, in
  a Web Worker, and plays against bots without a network. Games are saved on
  the device.
- **With the family, online.** Family members sign in with a code sent by
  e-mail and enter the family code once. They see who is online, open a
  table, and join each other's tables. The Convex backend holds the game, so
  no one sees another player's hidden cards. Online games are saved and
  survive a deploy.

## Quick Start

Use the Node version in `.nvmrc`.

1.  **Install dependencies** for the root, backend, and frontend:
    ```bash
    npm install
    npm install --prefix backend
    npm install --prefix frontend
    ```
2.  **Start the development backend and frontend:**
    ```bash
    npm run dev
    ```
3.  **Play:** open `http://localhost:5173` in your browser.

`npm run dev` runs `convex dev` (the project's Convex dev deployment, created
by `npm run convex:setup -- dev`) next to the Vite frontend. The dev
deployment also accepts anonymous sign-in (`ANYCARD_ANONYMOUS_SIGNIN=1`, never
set in production), so you can play without an e-mail code.
Settings are read from `~/.config/anycard/`, outside the repository; start
from the examples:

```bash
mkdir -p ~/.config/anycard
cp frontend/.env.example ~/.config/anycard/frontend.env
```

The deployment's own settings (family code, Brevo e-mail) are set by
`npm run convex:setup`, from `convex.env` and `brevo.env` in the same folder:
see [docs/deploy.md](docs/deploy.md). Building the Android app:
[frontend/android/MOBILE_ANDROID.md](frontend/android/MOBILE_ANDROID.md).
Deploying: [docs/deploy.md](docs/deploy.md).

## Note on View Transitions

The web app uses the **browser's native
[View Transition API](https://developer.mozilla.org/en-US/docs/Web/API/View_Transition_API)**
to animate card movements and state changes. These transitions are not mere
eye candy; they are **essential for gameplay**.

By following the cards as they move between the deck, the players' hands and
the table, players can keep track of the game. Without the transitions, cards
would simply teleport between states, and a player could miss, for example, a
card being turned face up as it moves between piles.

A **modern browser** that supports the View Transition API is therefore
required.

## Development & Disclaimer

This project was developed largely through AI-assisted coding workflows using
coding agents and language models. Manual fixes and reviews were still
applied, and the project is driven by a clear intuition and vision of what I
wanted to create.

**Important:** this is a hobby project, not a hardened product. The codebase
may contain bugs and security vulnerabilities. If you run a deployment for
others, deployment hardening, legal review and operational controls are your
responsibility. Please read [LICENSE.txt](LICENSE.txt): the software is
provided without warranty of any kind.

## Background & Philosophy

As software developers, we often assume card games are simple or even naive
examples of what software can do, but they offer a surprising depth of
features and serve as an excellent playground for **AI-assisted coding**.

### Scope & Mission

AnyCard was designed to implement and play almost any card game, focusing on
multiplayer classics such as Canasta, Bridge and Gin Rummy, and on regional
games such as Katko, Marjapussi, Scopa and Briscola. Rather than add one more
clone of the most popular games, I wanted to provide implementations of less
common ones.

The engine is strictly focused on **turn-based games** with standard or
regional decks. Real-time games (like Spit or Speed) and games that need
proprietary decks (like Uno) are out of scope.

### How it works

AnyCard runs on a game-agnostic, event-sourced engine. Each game is a plugin:
a rule module that validates moves and emits events, plus configuration files
for the deal and the table layout. The frontend draws cards, piles,
scoreboards and buttons from data and knows nothing about any particular game.
[ADDING_NEW_GAME.md](ADDING_NEW_GAME.md) shows how a game is added.

### Aesthetics & Look-and-Feel

I have placed a strong emphasis on graphics and the overall look and feel,
and tried to keep the game as close as possible to playing with a physical
deck.

- **High-quality SVGs:** many card game implementations lack good visuals.
  AnyCard uses high-quality SVG card sets from the community, which stay sharp
  even on high-resolution phones. I am deeply grateful for these open-source
  and public-domain contributions.
- **Mobile first:** AnyCard is built as a phone card game first, and the same
  tables work on tablets and in a desktop browser. Involved games like Bridge
  and Canasta benefit from a bigger screen, but every game is playable on a
  phone.
- **Fluid animation:** cards move by what they do. Deals tilt, draws lift
  into the hand, melds settle, and legal destinations light up under a
  dragged card.

### Rule Fidelity & Reputable Sources

I have aimed to implement the games as faithfully as possible to their
classical, best-known rules, without watering down the mechanics for the
digital format.

- **Authoritative sources:** my go-to reference has been
  [Pagat.com](https://www.pagat.com), edited by John McLeod. Each game's
  rules page in the app links its source and notes any deviation. I am
  grateful to the authors who publish these rules freely.
- **Simplifications:** many games support a varying number of players, but
  the rules often change with the player count, so each game here has a fixed
  number of players.

### Bots

Bots are deterministic code, not language models. A bot sees only what a
person in its seat would see: it samples the cards it cannot see, plays each
legal move forward through the real rules, and chooses the move with the best
outcome. In offline games the bots run on the phone, so no network is
needed.

### Project Status

AnyCard is a hobby project in active development. The games are played and
tested, but some surely still have bugs.

## Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md): the engine, the frontend and the bots.
- [ADDING_NEW_GAME.md](ADDING_NEW_GAME.md): adding a game as a plugin.
- [CONTEXT.md](CONTEXT.md) and [docs/adr/](docs/adr/): domain terms and
  decisions.
- [docs/agents/verification.md](docs/agents/verification.md): the checks.
- [CONTRIBUTING.md](CONTRIBUTING.md): how to contribute.

## License & Copyright

AnyCard is licensed under the **GNU Affero General Public License, version 3**
or (at your option) any later version. See [LICENSE.txt](LICENSE.txt) for the
full text.

Copyright (C) 2025 JPH.

### Third-Party Licenses

AnyCard includes third-party material with its own licences. Thanks to the
authors for making these available!

- **Playing card sets** (in `frontend/public/cards/`):
  - **atlasnye**: CC0 1.0 Universal by Dmitry Fomin.
  - **brescia**: CC BY-SA 4.0 by ZZandro.
  - **digitaldesignlabs**: LGPL 3.0 by Mike Hall, Warren Lockhart, Chris
    Aguilar, Byron Knoll.
  - **htdebeer**: LGPL-2.1 by Huub de Beer (htdebeer).
  - **napoletane**: CC0 1.0 Universal by linux1306 (card set), with Jokers
    under CC BY by Roberto Tamburrino.
  - **notpeter**: Public Domain / WTFPL by Peter Tripp (notpeter) and Byron
    Knoll.
  - **RevK**: CC0 1.0 Universal by Adrian Kennard.
  - **Card back and Jokers used in several sets**: GNU LGPL v3.0 by David
    Bellot.
- **Game rules**: many implementations follow the rules at
  [Pagat.com](https://www.pagat.com), edited by John McLeod.
- **Software dependencies** (React, Node.js, Convex and others)
  are used under their own licences (MIT, Apache-2.0 and others).

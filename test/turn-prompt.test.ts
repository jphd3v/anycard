import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent, GameView } from "../shared/schemas.js";
import { promptView, turnPrompt } from "../frontend/src/table/turnPrompt.js";
import { enabledActions } from "../frontend/src/table/barActions.js";

const view = (over: Partial<GameView>): GameView => ({
  gameId: "g",
  rulesId: "two-seats",
  gameName: "Two seats",
  stateVersion: 1,
  seats: [
    { seatId: "P1", name: "Anna", bot: false },
    { seatId: "P2", name: "Bot", bot: true },
  ],
  piles: [
    { id: "P1-hand", label: "Hand", ownerId: "P1", cards: [] },
    { id: "deck", label: "Stock", ownerId: null, cards: [] },
    { id: "discard", label: "Discard", ownerId: null, cards: [] },
  ],
  currentPlayer: "P1",
  winner: null,
  legalIntents: [],
  actions: { rows: 0, cols: 0, cells: [] },
  scoreboards: [],
  ...over,
});

const move = (fromPileId: string, toPileId: string): ClientIntent => ({
  type: "move",
  gameId: "g",
  playerId: "P1",
  fromPileId,
  toPileId,
  cardId: 1,
});

test("on someone else's turn, the prompt names who is playing", () => {
  assert.equal(
    turnPrompt(view({ currentPlayer: "P2" }), "P1", null),
    "Bot is playing"
  );
});

test("another player's chosen name is not translated", () => {
  assert.equal(
    turnPrompt(
      view({
        currentPlayer: "P2",
        seats: [
          {
            seatId: "P2",
            name: "Player 2",
            ownerLabel: "Alex",
            bot: false,
          },
        ],
      }),
      "P1",
      null
    ),
    "Alex is playing"
  );
});

test("the prompt names the playing hand rather than its controller", () => {
  assert.equal(
    turnPrompt(view({ currentPlayer: "P2", currentSeatId: "P1" }), "P1", null),
    "Anna is playing"
  );
});

test("on the viewer's turn, the prompt says where cards come from and go", () => {
  const legalIntents = [move("deck", "P1-hand"), move("discard", "P1-hand")];
  assert.equal(
    turnPrompt(view({ legalIntents }), "P1", null),
    "Your turn: take a card from Stock or Discard"
  );
  assert.equal(
    turnPrompt(
      view({ legalIntents: [move("P1-hand", "discard")] }),
      "P1",
      null
    ),
    "Your turn: play a card to Discard"
  );
});

const action = (id: string): ClientIntent => ({
  type: "action",
  gameId: "g",
  playerId: "P1",
  action: id,
});
const buttons = (...labels: string[]) => ({
  rows: 1,
  cols: labels.length,
  cells: labels.map((label, col) => ({
    id: label.toLowerCase().replace(/ /g, "-"),
    label,
    enabled: true,
    row: 0,
    col,
  })),
});

test("actions point at the bar button instead of repeating its label", () => {
  assert.equal(
    turnPrompt(
      view({
        legalIntents: [move("P1-hand", "discard"), action("pick-up-pile")],
        actions: buttons("Pick up pile"),
      }),
      "P1",
      null
    ),
    "Your turn: play a card to Discard, or use the button"
  );
  assert.equal(
    turnPrompt(
      view({
        legalIntents: [action("go"), action("pass")],
        actions: buttons("Go", "Pass"),
      }),
      "P1",
      null
    ),
    "Your turn: choose from the options"
  );
});

test("many actions, as a bidding box, ask the viewer to choose", () => {
  const labels = ["1♣", "1♦", "Pass"];
  assert.equal(
    turnPrompt(
      view({
        legalIntents: ["1♣", "1♦", "pass"].map(action),
        actions: buttons(...labels),
      }),
      "P1",
      null
    ),
    "Your turn: choose from the options"
  );
});

test("a finished game has no prompt", () => {
  assert.equal(turnPrompt(view({ winner: "P1" }), "P1", null), null);
});

test("the prompt names piles as the table does, never by their ids", () => {
  const piles = [
    { id: "P1-hand", ownerId: "P1", role: "hand" as const, cards: [] },
    { id: "deck", ownerId: null, role: "stock" as const, cards: [] },
    { id: "clubs-table", ownerId: null, role: "play" as const, cards: [] },
    { id: "spades-table", ownerId: null, role: "play" as const, cards: [] },
  ];
  const layout = {
    rulesId: "two-seats",
    rows: 1,
    cols: 1,
    zones: [],
    pileStyles: { "clubs-table": { label: "Clubs" } },
  };
  assert.equal(
    turnPrompt(
      view({
        piles,
        legalIntents: [
          move("deck", "P1-hand"),
          move("P1-hand", "clubs-table"),
          move("P1-hand", "spades-table"),
        ],
      }),
      "P1",
      layout
    ),
    "Your turn: take a card from the stock, or play a card to Clubs or the table"
  );
});

test("the line names who is playing while their move is still shown", () => {
  const theirs = view({ currentPlayer: "P2", stateVersion: 1 });
  const mine = view({
    currentPlayer: "P1",
    stateVersion: 2,
    legalIntents: [move("deck", "P1-hand")],
  });
  // Their card is still on its way: the line waits for it to land.
  assert.equal(promptView(theirs, mine, "P1"), theirs);
  // Your turn on screen: the newest state words it, so your move is named at
  // once and the line moves on as soon as you play.
  const played = view({ currentPlayer: "P2", stateVersion: 3 });
  assert.equal(promptView(mine, played, "P1"), played);
  assert.equal(promptView(mine, null, "P1"), mine);
});

test("moves between the viewer's hand and own table cards read as a swap", () => {
  const piles: GameView["piles"] = [
    { id: "P1-hand", label: "Hand", role: "hand", ownerId: "P1", cards: [] },
    {
      id: "P1-up",
      label: "Face up",
      role: "tableau",
      ownerId: "P1",
      cards: [],
    },
  ];
  assert.equal(
    turnPrompt(
      view({
        piles,
        legalIntents: [move("P1-hand", "P1-up"), move("P1-up", "P1-hand")],
      }),
      "P1",
      null
    ),
    "Your turn: swap a card with your table cards"
  );
});

test("a card just taken, which may go into the viewer's cards, is swapped in", () => {
  const piles: GameView["piles"] = [
    {
      id: "P1-draw",
      label: "Draw",
      role: "hand",
      ownerId: "P1",
      cards: [{ id: 1, faceDown: false }],
    },
    { id: "P1-a", label: "a", role: "tableau", ownerId: "P1", cards: [] },
    { id: "P1-b", label: "b", role: "tableau", ownerId: "P1", cards: [] },
    { id: "discard", label: "Discard", ownerId: null, cards: [] },
  ];
  assert.equal(
    turnPrompt(
      view({
        piles,
        legalIntents: [
          move("P1-draw", "P1-a"),
          move("P1-draw", "P1-b"),
          move("P1-draw", "discard"),
        ],
      }),
      "P1",
      null
    ),
    "Your turn: swap it into your cards, or play a card to Discard"
  );
});

test("a capture into the viewer's own won cards is not called a swap", () => {
  const piles: GameView["piles"] = [
    { id: "P1-hand", label: "Hand", role: "hand", ownerId: "P1", cards: [] },
    { id: "P1-won", label: "Won", role: "won", ownerId: "P1", cards: [] },
    { id: "table", label: "Table", role: "play", ownerId: null, cards: [] },
  ];
  assert.equal(
    turnPrompt(
      view({
        piles,
        legalIntents: [move("P1-hand", "P1-won"), move("P1-hand", "table")],
      }),
      "P1",
      null
    ),
    "Your turn: play a card to Table"
  );
});

test("the game's own words for the step replace the moves' wording", () => {
  assert.equal(
    turnPrompt(
      view({
        legalIntents: [move("deck", "P1-hand")],
        prompt: "remember your two face-up cards, then press Ready",
      }),
      "P1",
      null
    ),
    "Your turn: remember your two face-up cards, then press Ready"
  );
  assert.equal(
    turnPrompt(
      view({ currentPlayer: "P2", prompt: "not for the viewer" }),
      "P1",
      null
    ),
    "Bot is playing"
  );
});

test("a button does not outlast your turn while the table catches up", () => {
  const take = {
    rows: 1,
    cols: 1,
    cells: [{ id: "take", label: "Take", enabled: true, row: 0, col: 0 }],
  };
  const mine = view({ actions: take });
  const played = view({
    currentPlayer: "P2",
    stateVersion: 2,
    actions: { rows: 0, cols: 0, cells: [] },
  });
  assert.deepEqual(enabledActions(promptView(mine, played, "P1")), []);
  assert.equal(
    turnPrompt(promptView(mine, played, "P1"), "P1", null),
    "Bot is playing"
  );
  assert.equal(enabledActions(promptView(mine, null, "P1")).length, 1);
});

test("another player's turn uses the same translated name as the table", async () => {
  const { setLanguage } = await import("../frontend/src/i18n/index.js");
  const { addGameTranslations, setActiveGame } =
    await import("../frontend/src/i18n/gameText.js");
  try {
    addGameTranslations("bridge", { fi: { South: "Etelä" } });
    setActiveGame("bridge");
    setLanguage("fi");
    assert.equal(
      turnPrompt(
        view({
          currentPlayer: "P2",
          seats: [{ seatId: "P2", name: "South", bot: true }],
        }),
        "P1",
        null
      ),
      "Etelä pelaa"
    );
    addGameTranslations("crazy-eights", { it: { "Player 2": "Giocatore 2" } });
    setActiveGame("crazy-eights");
    setLanguage("it");
    assert.equal(
      turnPrompt(
        view({
          currentPlayer: "P2",
          seats: [{ seatId: "P2", name: "Player 2", bot: true }],
        }),
        "P1",
        null
      ),
      "Gioca Giocatore 2"
    );
    assert.equal(
      turnPrompt(
        view({
          currentPlayer: "P2",
          seats: [{ seatId: "P2", name: "Anna", bot: false }],
        }),
        "P1",
        null
      ),
      "Gioca Anna"
    );
  } finally {
    setActiveGame(null);
    setLanguage("en");
  }
});

test("on the turn of a player who is away, the prompt says so and that a bot plays soon", () => {
  assert.equal(
    turnPrompt(
      view({
        currentPlayer: "P2",
        seats: [
          { seatId: "P1", name: "Anna", bot: false, presence: "here" },
          { seatId: "P2", name: "Ben", bot: false, presence: "away" },
        ],
      }),
      "P1",
      null
    ),
    "Ben is away; a bot plays for them in a minute"
  );
});

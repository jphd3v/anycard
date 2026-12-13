import { test } from "node:test";
import assert from "node:assert/strict";
import type {
  ClientIntent,
  GameLayout,
  GameView,
  PileView,
} from "../shared/schemas.js";
import { arrangeByRole } from "../frontend/src/table/roleArrangement.js";
import { roleTableSizes } from "../frontend/src/table/roleTableSizes.js";

const card = (id: number, faceDown: boolean) => ({ id, faceDown });

function pile(
  id: string,
  role: NonNullable<PileView["role"]>,
  count: number,
  extra: Partial<PileView> = {}
): PileView {
  return {
    id,
    label: id,
    role,
    ownerId: null,
    cards: Array.from({ length: count }, (_, i) =>
      card(i, role === "hand" || role === "stock")
    ),
    totalCards: count,
    ...extra,
  };
}

function table(piles: PileView[], legalIntents: ClientIntent[] = []): GameView {
  return {
    gameId: "g",
    rulesId: "four-seats",
    gameName: "Four seats",
    stateVersion: 1,
    piles,
    seats: ["S", "W", "N", "E"].map((seatId) => ({
      seatId,
      bot: false,
    })),
    legalIntents,
    currentPlayer: "S",
    winner: null,
    actions: { rows: 0, cols: 0, cells: [] },
    scoreboards: [],
  };
}

const onTable = (view: GameView) => new Set(view.piles.map((pile) => pile.id));

test("the others sit across the top in playing order after the viewer", () => {
  const view = table(
    ["S", "W", "N", "E"].map((seat) =>
      pile(`${seat}-hand`, "hand", 11, { ownerId: seat })
    )
  );
  const { others, mine } = arrangeByRole(view, "N", onTable(view));
  assert.deepEqual(
    others.map((seat) => seat.seatId),
    ["E", "S", "W"]
  );
  assert.equal(mine?.handPileId, "N-hand");
  assert.equal(mine?.cardCount, 11);
});

test("team cards show once, with the viewer when the viewer is on the team", () => {
  const view = table([
    pile("S-hand", "hand", 5, { ownerId: "S" }),
    pile("A-1", "laid", 3, { team: ["S", "N"] }),
    pile("B-1", "laid", 4, { team: ["W", "E"] }),
    pile("A-won", "won", 8, { team: ["S", "N"] }),
  ]);
  const { others, mine } = arrangeByRole(view, "S", onTable(view));
  assert.deepEqual(mine?.pileIds, ["A-1"]);
  assert.deepEqual(
    others.flatMap((seat) => seat.pileIds),
    ["B-1"],
    "the other team's cards sit with its first player, West"
  );
  assert.equal(others.find((s) => s.seatId === "W")?.pileIds[0], "B-1");
});

test("empty laid-down places show only where the viewer can play now", () => {
  const empty = pile("A-2", "laid", 0, { team: ["S", "N"] });
  const other = pile("A-3", "laid", 0, { team: ["S", "N"] });
  const move: ClientIntent = {
    type: "move",
    gameId: "g",
    playerId: "S",
    fromPileId: "S-hand",
    toPileId: "A-2",
    cardId: 1,
  };
  const view = table(
    [pile("S-hand", "hand", 5, { ownerId: "S" }), empty, other],
    [move]
  );
  assert.deepEqual(arrangeByRole(view, "S", onTable(view)).mine?.pileIds, [
    "A-2",
  ]);
});

test("the middle holds stock, discard and play, and an empty aside pile drops out", () => {
  const view = table([
    pile("stock", "stock", 30),
    pile("discard", "discard", 1),
    pile("table", "play", 0),
    pile("burned", "aside", 0),
  ]);
  assert.deepEqual(arrangeByRole(view, "S", onTable(view)).middle, [
    "stock",
    "discard",
    "table",
  ]);
});

test("a pile the rules leave unused takes no place in the middle while empty", () => {
  const view = table([
    pile("stock", "stock", 0, { unused: true }),
    pile("trump", "play", 1, { unused: true }),
    pile("trick", "play", 0),
  ]);
  assert.deepEqual(arrangeByRole(view, "S", onTable(view)).middle, [
    "trump",
    "trick",
  ]);
});

test("an empty aside pile shows while the viewer can put a card there", () => {
  const move: ClientIntent = {
    type: "move",
    gameId: "g",
    playerId: "S",
    fromPileId: "S-hand",
    toPileId: "crib",
    cardId: 1,
  };
  const view = table(
    [
      pile("S-hand", "hand", 6, { ownerId: "S" }),
      pile("crib", "aside", 0),
      pile("play", "play", 0),
    ],
    [move]
  );
  assert.deepEqual(arrangeByRole(view, "S", onTable(view)).middle, [
    "crib",
    "play",
  ]);
});

test("an exposed hand at another seat is shown face up", () => {
  const exposed = pile("E-hand", "hand", 13, { ownerId: "E" });
  exposed.cards = exposed.cards.map((c) => ({ ...c, faceDown: false }));
  const view = table([pile("S-hand", "hand", 13, { ownerId: "S" }), exposed]);
  const east = arrangeByRole(view, "S", onTable(view)).others.find(
    (s) => s.seatId === "E"
  );
  assert.equal(east?.handFaceUp, true);
});

test("a long hand overlaps more before its cards shrink, and always fits", () => {
  const few = roleTableSizes({
    width: 390,
    height: 700,
    cardAspect: 0.7,
    handCount: 5,
  });
  const many = roleTableSizes({
    width: 390,
    height: 700,
    cardAspect: 0.7,
    handCount: 15,
  });
  const fits = (size: { height: number; fan: number }, n: number) =>
    size.height * 0.7 + size.fan * (n - 1) <= 390 - 24 + 0.5;
  assert.ok(fits(few.hand, 5) && fits(many.hand, 15));
  assert.ok(many.hand.fan < few.hand.fan, "the longer hand overlaps more");
  assert.ok(few.hand.height > few.middle.height, "the hand is the largest");
});

test("a pile the layout leaves off the table is not drawn", () => {
  const view = table([
    pile("S-hand", "hand", 5, { ownerId: "S" }),
    pile("deck", "stock", 30),
  ]);
  const shown = new Set(["S-hand"]);
  const arranged = arrangeByRole(view, "S", shown);
  assert.deepEqual(arranged.middle, [], "the stock stays out of sight");
});

test("won cards are kept at their seat, out of sight, so collected cards travel there", () => {
  const view = table([
    pile("S-hand", "hand", 3, { ownerId: "S" }),
    pile("W-hand", "hand", 3, { ownerId: "W" }),
    pile("S-won", "won", 0, { ownerId: "S" }),
    pile("W-won", "won", 4, { ownerId: "W" }),
    pile("N-won", "won", 0, { ownerId: "N" }),
  ]);
  const { mine, others } = arrangeByRole(view, "S", onTable(view));
  assert.deepEqual(mine?.wonPileIds, ["S-won"]);
  assert.deepEqual(
    others.map((seat) => [seat.seatId, seat.wonPileIds]),
    [
      ["W", ["W-won"]],
      ["N", ["N-won"]],
      ["E", []],
    ]
  );
  assert.equal(mine?.pileIds.length, 0);
});

const compassLayout: GameLayout = {
  rulesId: "four-seats",
  rows: 5,
  cols: 4,
  zones: [
    { id: "north", cell: { row: 0, col: 0, colspan: 4 }, piles: ["N-hand"] },
    { id: "west", cell: { row: 1, col: 0, rowspan: 3 }, piles: ["W-hand"] },
    { id: "middle", cell: { row: 1, col: 1, colspan: 2 }, piles: ["trick"] },
    { id: "east", cell: { row: 1, col: 3, rowspan: 3 }, piles: ["E-hand"] },
    { id: "south", cell: { row: 4, col: 0, colspan: 4 }, piles: ["S-hand"] },
  ],
};

const fourHands = () =>
  table(
    ["S", "W", "N", "E"].map((seat) =>
      pile(`${seat}-hand`, "hand", 13, { ownerId: seat })
    )
  );

const edges = (view: GameView, viewer: string, layout?: GameLayout) =>
  Object.fromEntries(
    arrangeByRole(view, viewer, onTable(view), layout).others.map((seat) => [
      seat.seatId,
      seat.edge,
    ])
  );

test("seats keep their compass places from the layout, turned so the viewer is at the bottom", () => {
  const view = fourHands();
  assert.deepEqual(edges(view, "S", compassLayout), {
    W: "left",
    N: "top",
    E: "right",
  });
  assert.deepEqual(edges(view, "N", compassLayout), {
    E: "left",
    S: "top",
    W: "right",
  });
  assert.deepEqual(edges(view, "W", compassLayout), {
    N: "left",
    E: "top",
    S: "right",
  });
});

test("without seat places in the layout, the others sit across the top", () => {
  const view = fourHands();
  const flat: GameLayout = {
    rulesId: "four-seats",
    rows: 1,
    cols: 4,
    zones: ["S", "W", "N", "E"].map((seat, col) => ({
      id: seat,
      cell: { row: 0, col },
      piles: [`${seat}-hand`],
    })),
  };
  for (const layout of [undefined, flat]) {
    assert.deepEqual(Object.values(edges(view, "S", layout)), [
      "top",
      "top",
      "top",
    ]);
  }
});

test("an exposed hand is drawn at the viewer's hand size, and both fit", () => {
  const sizes = roleTableSizes({
    width: 390,
    height: 700,
    cardAspect: 0.7,
    handCount: 7,
    exposedCount: 13,
  });
  assert.equal(sizes.exposed.height, sizes.hand.height);
  const fits = (size: { height: number; fan: number }, n: number) =>
    size.height * 0.7 + size.fan * (n - 1) <= 390 - 24 + 0.5;
  assert.ok(fits(sizes.exposed, 13) && fits(sizes.hand, 7));
  assert.ok(sizes.exposed.height > sizes.others.height * 2);
});

test("the middle's cards shrink until its piles fit beside one another", () => {
  const columns = Array.from({ length: 4 }, () => ({
    count: 13,
    layout: "vertical" as const,
  }));
  const box = { width: 270, height: 420 };
  const roomy = roleTableSizes({
    width: 390,
    height: 750,
    cardAspect: 0.7,
    handCount: 6,
  });
  const fitted = roleTableSizes({
    width: 390,
    height: 750,
    cardAspect: 0.7,
    handCount: 6,
    middle: { ...box, piles: columns },
  });
  const { height, fan } = fitted.middle;
  assert.ok(height < roomy.middle.height, "the columns need smaller cards");
  assert.ok(
    4 * height * 0.7 + 3 * 20 <= box.width,
    "the four columns stand side by side"
  );
  assert.ok(height * (1 + 0.28 * 12) + 20 <= box.height, "and fit its height");
  assert.equal(fan, height * 0.7 * 0.3);

  const few = roleTableSizes({
    width: 390,
    height: 750,
    cardAspect: 0.7,
    handCount: 6,
    middle: { ...box, piles: [{ count: 1, layout: "complete" }] },
  });
  assert.deepEqual(few.middle, roomy.middle, "a roomy middle keeps its size");
});

test("a long row in the middle overlaps more before the middle's cards shrink", () => {
  const sizes = roleTableSizes({
    width: 390,
    height: 750,
    cardAspect: 0.7,
    handCount: 11,
    middle: {
      width: 374,
      height: 300,
      piles: [
        { count: 30, layout: "complete" },
        { count: 16, layout: "horizontal" },
      ],
    },
  });
  const [stock, discard] = sizes.middlePiles;
  const w = sizes.middle.height * 0.7;
  assert.ok(sizes.middle.height >= 100, "the cards keep their size");
  assert.ok(discard.fan < w * 0.3, "the row overlaps more");
  assert.ok(w + discard.fan * 15 <= 374 + 0.5, "and fits the width");
  assert.equal(discard.scroll, false);
  assert.equal(stock.scroll, false);
});

test("stacks in the middle are as wide as their cards' offsets make them", () => {
  // Two stacks of 20 and 11 cards are 7.25px wider than two bare cards: a
  // middle with room for one row only sizes them as drawn.
  const sizes = roleTableSizes({
    width: 390,
    height: 844,
    cardAspect: 74 / 103,
    handCount: 11,
    middle: {
      width: 170,
      height: 150,
      piles: [
        { count: 20, layout: "complete" },
        { count: 11, layout: "complete" },
      ],
    },
  });
  const w = Math.round(sizes.middle.height * (74 / 103));
  assert.ok(w + 19 * 0.25 + 20 + w + 10 * 0.25 <= 170, "the two fit a row");
});

test("cards in play share a row by overlapping more before they wrap", () => {
  const sizes = roleTableSizes({
    width: 844,
    height: 390,
    cardAspect: 5 / 7,
    handCount: 11,
    middle: {
      width: 438,
      height: 231,
      piles: [
        { count: 30, layout: "complete" },
        { count: 22, layout: "horizontal" },
        { count: 11, layout: "complete" },
        { count: 11, layout: "complete", breakBefore: true },
      ],
    },
  });
  const [stock, discard] = sizes.middlePiles;
  const w = Math.round(sizes.middle.height * (5 / 7));
  assert.ok(sizes.middle.height >= 56, "the cards stay readable");
  assert.ok(
    w + 29 * 0.25 + 20 + w + 21 * discard.fan <= 438,
    "the discard fits beside the stock"
  );
  assert.equal(stock.scroll, false);
  assert.equal(discard.scroll, false);
});

test("a row the layout's grid keeps shrinks its cards rather than wrap", () => {
  const middle = {
    width: 170,
    height: 476,
    piles: [
      { count: 15, layout: "complete" as const, keepsRow: true },
      { count: 1, layout: "complete" as const, keepsRow: true },
      {
        count: 4,
        layout: "horizontal" as const,
        breakBefore: true,
        keepsRow: true,
      },
    ],
  };
  const sizes = roleTableSizes({
    width: 390,
    height: 844,
    cardAspect: 5 / 7,
    handCount: 9,
    middle,
  });
  const w = Math.round(sizes.middle.height * (5 / 7));
  assert.ok(w + 14 * 0.25 + 20 + w <= 170, "stock and trump share a row");
});

test("cards in play padded for a stack beside them fit with the padding", () => {
  const sizes = roleTableSizes({
    width: 844,
    height: 390,
    cardAspect: 5 / 7,
    handCount: 9,
    middle: {
      width: 300,
      height: 231,
      piles: [
        { count: 10, layout: "complete" },
        { count: 4, layout: "horizontal", besideStacks: 1 },
      ],
    },
  });
  const [, trick] = sizes.middlePiles;
  const w = Math.round(sizes.middle.height * (5 / 7));
  assert.ok(
    w + 9 * 0.25 + 20 + w + 3 * trick.fan + w + 20 <= 300,
    "stack, cards and the stack's room on the right share one row"
  );
});

test("a row too long to read in full scrolls instead of shrinking the middle", () => {
  const sizes = roleTableSizes({
    width: 390,
    height: 750,
    cardAspect: 0.7,
    handCount: 11,
    middle: {
      width: 374,
      height: 300,
      piles: [
        { count: 30, layout: "complete" },
        { count: 60, layout: "horizontal" },
      ],
    },
  });
  const [stock, discard] = sizes.middlePiles;
  const w = sizes.middle.height * 0.7;
  assert.ok(sizes.middle.height >= 56, "the cards stay readable");
  assert.equal(discard.scroll, true);
  assert.ok(discard.fan >= w * 0.22 - 0.01, "with their indices showing");
  assert.equal(stock.scroll, false);
});

test("the viewer's empty hand leaves no place, even when cards may go there", () => {
  const view = table(
    [
      pile("S-hand", "hand", 0, { ownerId: "S" }),
      pile("S-up", "laid", 6, { ownerId: "S" }),
    ],
    [
      {
        type: "move",
        gameId: "g",
        playerId: "S",
        fromPileId: "S-up",
        toPileId: "S-hand",
        cardId: 1,
      },
    ]
  );
  const { mine } = arrangeByRole(view, "S", onTable(view));
  assert.equal(mine?.handPileId, undefined);
  assert.deepEqual(mine?.pileIds, ["S-up"]);
});

test("the viewer's empty hand shows while a card may be taken into it from the table", () => {
  const view = table(
    [pile("S-hand", "hand", 0, { ownerId: "S" }), pile("deck", "stock", 30)],
    [
      {
        type: "move",
        gameId: "g",
        playerId: "S",
        fromPileId: "deck",
        toPileId: "S-hand",
        cardId: 1,
      },
    ]
  );
  const { mine } = arrangeByRole(view, "S", onTable(view));
  assert.equal(mine?.handPileId, "S-hand");
});

test("the viewer's empty hand keeps its place when the layout says so", () => {
  // Golf's draw pile, between turns: no move can fill it now.
  const view = table([
    pile("S-hand", "hand", 0, { ownerId: "S" }),
    pile("deck", "stock", 30),
  ]);
  const layout: GameLayout = {
    rulesId: "four-seats",
    rows: 1,
    cols: 1,
    zones: [],
    pileStyles: { "S-hand": { keepPlace: true } },
  };
  const { mine } = arrangeByRole(view, "S", onTable(view), layout);
  assert.equal(mine?.handPileId, "S-hand");
  assert.equal(
    arrangeByRole(view, "S", onTable(view)).mine?.handPileId,
    undefined,
    "without it, an empty hand leaves no place"
  );
});

test("a hand the viewer knows only some cards of stays hidden at its seat", () => {
  const known = pile("E-hand", "hand", 5, { ownerId: "E" });
  known.cards[0] = { ...known.cards[0], faceDown: false };
  const view = table([pile("S-hand", "hand", 5, { ownerId: "S" }), known]);
  const east = arrangeByRole(view, "S", onTable(view)).others.find(
    (seat) => seat.seatId === "E"
  );
  assert.equal(east?.handFaceUp, false);
});

test("won cards the layout leaves off the table are still kept at their seat", () => {
  const view = table([
    pile("S-hand", "hand", 3, { ownerId: "S" }),
    pile("EW-won", "won", 4, { team: ["E", "W"] }),
  ]);
  const shown = new Set(["S-hand"]);
  const { others } = arrangeByRole(view, "S", shown);
  assert.deepEqual(
    others.map((seat) => [seat.seatId, seat.wonPileIds]),
    [
      ["W", ["EW-won"]],
      ["N", []],
      ["E", []],
    ]
  );
});

test("another seat's empty hand is still kept at its seat, so dealt cards go there", () => {
  const view = table([
    pile("S-hand", "hand", 0, { ownerId: "S" }),
    pile("W-hand", "hand", 0, { ownerId: "W" }),
  ]);
  const west = arrangeByRole(view, "S", onTable(view)).others[0];
  assert.equal(west.handPileId, "W-hand");
  assert.equal(west.handFaceUp, false);
});

test("a team's won cards are kept with the teammate whose turn it is", () => {
  const view = {
    ...table([
      pile("S-hand", "hand", 3, { ownerId: "S" }),
      pile("EW-won", "won", 4, { team: ["E", "W"] }),
      pile("NS-won", "won", 4, { team: ["N", "S"] }),
    ]),
    currentPlayer: "E",
  };
  const { mine, others } = arrangeByRole(view, "S", onTable(view));
  const wonAt = Object.fromEntries(
    others.map((seat) => [seat.seatId, seat.wonPileIds])
  );
  assert.deepEqual(wonAt, { W: [], N: [], E: ["EW-won"] });
  assert.deepEqual(mine?.wonPileIds, ["NS-won"]);
  const northToPlay = arrangeByRole(
    { ...view, currentPlayer: "N" },
    "S",
    onTable(view)
  );
  assert.deepEqual(northToPlay.mine?.wonPileIds, []);
  assert.deepEqual(
    northToPlay.others.find((seat) => seat.seatId === "N")?.wonPileIds,
    ["NS-won"]
  );
});

test("a middle squeezed below a readable card says so, and laid cards give up room for it", () => {
  const table = { width: 390, height: 750, cardAspect: 0.7, handCount: 8 };
  const piles = [
    { count: 11, layout: "complete" as const },
    { count: 49, layout: "complete" as const },
  ];
  const squeezed = roleTableSizes({
    ...table,
    middle: { width: 374, height: 50, piles },
  });
  assert.equal(squeezed.middleCramped, true);
  assert.ok(squeezed.middle.height < 56);

  const roomy = roleTableSizes({
    ...table,
    middle: { width: 374, height: 200, piles },
  });
  assert.equal(roomy.middleCramped, false);

  const shrunk = roleTableSizes({ ...table, laidShrink: 16 });
  assert.equal(shrunk.laid.height, roomy.laid.height - 16);
  const floor = roleTableSizes({ ...table, laidShrink: 500 });
  assert.equal(floor.laid.height, 44, "laid cards never go below 44");
});

test("an open panel keeps the middle's cards above it, moving them only as far as they must", () => {
  // Joker on a phone on its side: the stock, the trick and the trump.
  const piles = [
    { count: 1, layout: "complete" as const },
    { count: 4, layout: "horizontal" as const },
    { count: 1, layout: "complete" as const },
  ];
  const sized = (height: number, panel: number) =>
    roleTableSizes({
      width: 844,
      height: 390,
      cardAspect: 0.7,
      handCount: 5,
      middle: { width: 430, height, piles, panel },
    });
  const closed = sized(231, 0);
  assert.equal(closed.middleBelow, 0);
  // The cards keep their size and rise just enough to clear the panel:
  // centred in the rest, the room under them is the panel's.
  const open = sized(231, 68);
  assert.equal(open.middle.height, closed.middle.height);
  const content = open.middleTitle + open.middle.height + 20;
  const under = (231 - open.middleBelow - content) / 2 + open.middleBelow;
  assert.ok(open.middleBelow > 0 && open.middleBelow < 68);
  assert.ok(Math.abs(under - 68) <= 1, `room under the cards: ${under}`);
  // A panel that already clears the centred cards moves nothing.
  assert.equal(sized(400, 68).middleBelow, 0);
  // A panel that leaves too little room: the cards shrink to fit above it.
  const tall = sized(231, 150);
  assert.ok(tall.middle.height < closed.middle.height);
  assert.ok(
    tall.middleTitle + tall.middle.height + 20 <= 231 - 150,
    "the cards fit above the panel"
  );
});

import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  GameLayout,
  GameView,
  PileView,
  ViewEventPayload,
} from "../shared/schemas.js";
import {
  ACTION_HIGHLIGHT_MS,
  WIDGET_HIGHLIGHT_MS,
  createViewPresenter,
  type PresenterFrame,
} from "../frontend/src/presenter/viewPresenter.js";
import { ACTION_BUBBLE_MS } from "../frontend/src/presenter/floating.js";
import { COUNT_STEP_MS } from "../frontend/src/presenter/scoreCount.js";
import { SHOWN_BEFORE_TAKEN_MS } from "../frontend/src/utils/animationTimings.js";
import { START_GAME_PENDING_TIMEOUT_MS } from "../frontend/src/presenter/startGameProgress.js";
import {
  ANNOUNCEMENT_CHAIN_GAP_MS,
  ANNOUNCEMENT_MIN_VISIBLE_MS,
} from "../frontend/src/presenter/announcementQueue.js";
import type {
  TransitionHandle,
  TransitionRunner,
} from "../frontend/src/presenter/ports.js";
import { FakeClock, flushMicrotasks } from "./fake-clock.js";

const immediateTransitions: TransitionRunner = {
  isAvailable: () => true,
  start: (update) => {
    update();
    return { finished: Promise.resolve() };
  },
};

/** Holds every transition open until the test finishes it, like a slow browser animation. */
class ManualTransitions implements TransitionRunner {
  pending: (() => void)[] = [];

  isAvailable() {
    return true;
  }

  // Like a skipped browser transition, finishing early still runs the update.
  start(update: () => void): TransitionHandle {
    let resolve = () => {};
    const finished = new Promise<void>((done) => {
      resolve = done;
    });
    let ran = false;
    const finish = () => {
      if (!ran) {
        ran = true;
        update();
      }
      resolve();
    };
    this.pending.push(finish);
    return { finished, skip: finish };
  }

  async finishAll() {
    for (let guard = 0; guard < 100; guard += 1) {
      await flushMicrotasks();
      const finish = this.pending.shift();
      if (!finish) return;
      finish();
    }
    throw new Error("transitions never settled");
  }
}

const LAYOUT: GameLayout = {
  rulesId: "test",
  rows: 2,
  cols: 1,
  zones: [
    { id: "zone-deck", cell: { row: 0, col: 0 }, piles: ["deck"] },
    { id: "zone-p2", cell: { row: 1, col: 0 }, piles: ["hand-p2"] },
  ],
  pileStyles: { "hand-p2": { isHand: true } },
};

function pile(id: string, cardIds: number[], ownerId?: string): PileView {
  return {
    id,
    label: id,
    ownerId,
    cards: cardIds.map((cardId) => ({ id: cardId, faceDown: false })),
  };
}

function makeView(
  stateVersion: number,
  deck: number[],
  hand: number[],
  extra: Partial<GameView> = {}
): GameView {
  return {
    gameId: "g1",
    rulesId: "test",
    gameName: "Test",
    stateVersion,
    piles: [pile("deck", deck), pile("hand-p2", hand, "p2")],
    winner: null,
    currentPlayer: "p2",
    actions: { rows: 0, cols: 0, cells: [] },
    rulesState: { hasDealt: true },
    scoreboards: [],
    ...extra,
  };
}

function deal(cardId: number): ViewEventPayload {
  return {
    type: "move-cards",
    fromPileId: "deck",
    toPileId: "hand-p2",
    cardIds: [cardId],
  };
}

function cardsIn(view: GameView | null, pileId: string): number[] {
  return view?.piles.find((p) => p.id === pileId)?.cards.map((c) => c.id) ?? [];
}

function setup(
  options: {
    transitions?: TransitionRunner;
    playerId?: string;
    drawnOffLayoutPileIds?: ReadonlySet<string>;
    skipDeals?: boolean;
    layout?: GameLayout | null;
    reducedMotion?: boolean;
  } = {}
) {
  const clock = new FakeClock();
  const frames: PresenterFrame[] = [];
  const durations: number[] = [];
  const sounds: string[] = [];
  let logClears = 0;
  const presenter = createViewPresenter({
    clock,
    transitions: options.transitions ?? immediateTransitions,
    effects: {
      playSound: (sound) => sounds.push(sound),
      stopSounds: () => {},
      setTransitionDuration: (ms) => durations.push(ms),
      getFlipPauseMs: () => 0,
      reducedMotion: () => options.reducedMotion ?? false,
      clearLogs: () => {
        logClears += 1;
      },
    },
    getContext: () => ({
      layout: options.layout === undefined ? LAYOUT : options.layout,
      pileSortSelections: {},
      playerId: options.playerId ?? "p1",
      isModalOverlayOpen: false,
      drawnOffLayoutPileIds: options.drawnOffLayoutPileIds,
      skipDeals: options.skipDeals,
    }),
    render: (frame) => frames.push(frame),
  });
  const shownVersions = () =>
    frames
      .map((frame) => frame.view?.stateVersion)
      .filter((version) => version !== undefined)
      .filter(
        (version, index, all) => index === 0 || version !== all[index - 1]
      );
  return {
    clock,
    frames,
    durations,
    sounds,
    presenter,
    shownVersions,
    logClears: () => logClears,
  };
}

test("payloads are shown in arrival order, each animated from the previous view", async () => {
  const { presenter, frames, shownVersions } = setup();

  const done = presenter.receive(makeView(1, [1, 2], []));
  void presenter.receive(makeView(2, [2], [1], { lastViewEvents: [deal(1)] }));
  void presenter.receive(
    makeView(3, [], [1, 2], { lastViewEvents: [deal(2)] })
  );
  await done;

  assert.deepEqual(shownVersions(), [1, 2, 3]);
  const animatedStep = frames.find(
    (frame) =>
      frame.view?.stateVersion === 1 &&
      cardsIn(frame.view, "hand-p2").includes(1)
  );
  assert.ok(animatedStep, "card 1 moves on top of the previous view");
  assert.ok(
    frames.some((frame) => frame.transitionCardIds?.has(1)),
    "the moving card is named for the transition"
  );
  const last = presenter.getFrame();
  assert.deepEqual(cardsIn(last.view, "hand-p2"), [1, 2]);
  assert.equal(last.transitionCardIds, null);
});

test("players who change places sit at their new places before the cards travel", async () => {
  const { presenter, frames } = setup();
  await presenter.receive(makeView(1, [1], [], { seatOrder: ["p1", "p2"] }));
  await presenter.receive(
    makeView(2, [], [1], {
      seatOrder: ["p2", "p1"],
      lastViewEvents: [deal(1)],
    })
  );
  const flight = frames.find((frame) => frame.transitionCardIds?.has(1));
  assert.deepEqual(flight?.view?.seatOrder, ["p2", "p1"]);
  assert.deepEqual(cardsIn(flight?.view ?? null, "hand-p2"), []);
});

test("reset drops queued payloads and stops an in-flight animation from rendering", async () => {
  const transitions = new ManualTransitions();
  const { presenter, frames } = setup({ transitions });

  await presenter.receive(makeView(1, [1, 2], []));
  const inFlight = presenter.receive(
    makeView(2, [2], [1], { lastViewEvents: [deal(1)] })
  );
  void presenter.receive(
    makeView(3, [], [1, 2], { lastViewEvents: [deal(2)] })
  );
  assert.equal(transitions.pending.length, 1, "payload 2 is mid-animation");

  presenter.reset();
  const framesAtReset = frames.length;
  await transitions.finishAll();
  await inFlight;

  assert.equal(presenter.getFrame().view, null);
  assert.ok(
    frames.slice(framesAtReset).every((frame) => frame.view === null),
    "nothing from before the reset is rendered afterwards"
  );

  await presenter.receive(makeView(7, [1], []));
  assert.equal(presenter.getFrame().view?.stateVersion, 7);
});

test("skip jumps to the in-flight payload's final view and drops older queued payloads", async () => {
  const transitions = new ManualTransitions();
  const { presenter, shownVersions, durations } = setup({ transitions });

  await presenter.receive(makeView(1, [1, 2, 3, 4], []));
  const done = presenter.receive(
    makeView(2, [2, 3, 4], [1], { lastViewEvents: [deal(1)] })
  );
  void presenter.receive(
    makeView(3, [3, 4], [1, 2], { lastViewEvents: [deal(2)] })
  );
  void presenter.receive(
    makeView(4, [2, 4], [1, 3], { lastViewEvents: [deal(3)] })
  );

  presenter.requestSkip();
  assert.equal(durations.at(-1), 0);
  await transitions.finishAll();
  await done;

  assert.deepEqual(shownVersions(), [1, 2, 4]);
  assert.deepEqual(cardsIn(presenter.getFrame().view, "hand-p2"), [1, 3]);
});

test("only the latest state's final view offers legal intents", async () => {
  const transitions = new ManualTransitions();
  const { presenter, frames } = setup({ transitions });
  const playCard = (cardId: number) => ({
    type: "move" as const,
    gameId: "g1",
    playerId: "p2",
    fromPileId: "hand-p2",
    toPileId: "deck",
    cardId,
  });

  await presenter.receive(
    makeView(1, [1, 2], [], { legalIntents: [playCard(9)] })
  );
  assert.deepEqual(presenter.getFrame().view?.legalIntents, [playCard(9)]);

  const done = presenter.receive(
    makeView(2, [2], [1], {
      lastViewEvents: [deal(1)],
      legalIntents: [playCard(1)],
    })
  );
  void presenter.receive(
    makeView(3, [], [1, 2], {
      lastViewEvents: [deal(2)],
      legalIntents: [playCard(2)],
    })
  );
  const framesAfterNewer = frames.length;
  await transitions.finishAll();
  await done;

  const animating = frames.slice(framesAfterNewer, -1);
  assert.ok(animating.some((frame) => frame.view?.stateVersion === 2));
  assert.ok(
    animating.every(
      (frame) =>
        !(frame.view?.legalIntents ?? []).some(
          (intent) => intent.type === "move" && intent.cardId === 1
        )
    ),
    "no frame shown while the table catches up offers a stale state's card"
  );
  assert.deepEqual(presenter.getFrame().view?.legalIntents, [playCard(2)]);
  assert.ok(
    animating
      .filter((frame) => frame.view?.stateVersion === 2)
      .every((frame) => frame.latestView?.stateVersion === 3),
    "while it catches up, the frame says which state it is heading for"
  );
  assert.deepEqual(presenter.getFrame().latestView?.legalIntents, [
    playCard(2),
  ]);
});

test("the table is settled only once every queued state has been shown", async () => {
  const transitions = new ManualTransitions();
  const { presenter, frames } = setup({ transitions });

  await presenter.receive(makeView(1, [1, 2], []));
  assert.equal(presenter.getFrame().settled, true);

  const framesBefore = frames.length;
  const done = presenter.receive(
    makeView(2, [2], [1], { lastViewEvents: [deal(1)] })
  );
  await flushMicrotasks();
  assert.equal(presenter.getFrame().settled, false, "animating the deal");
  await transitions.finishAll();
  await done;

  assert.ok(frames.slice(framesBefore, -1).every((frame) => !frame.settled));
  assert.equal(presenter.getFrame().settled, true);
  assert.equal(presenter.getFrame().view?.stateVersion, 2);
});

test("the newest state offers its intents while its last move still travels", async () => {
  const transitions = new ManualTransitions();
  const { presenter } = setup({ transitions });
  const playCard = (cardId: number) => ({
    type: "move" as const,
    gameId: "g1",
    playerId: "p2",
    fromPileId: "hand-p2",
    toPileId: "deck",
    cardId,
  });

  await presenter.receive(makeView(1, [1, 2], [], { currentPlayer: "p1" }));
  const done = presenter.receive(
    makeView(2, [2], [1], {
      lastViewEvents: [deal(1)],
      legalIntents: [playCard(1)],
    })
  );
  assert.equal(transitions.pending.length, 1, "the move is travelling");
  assert.equal(presenter.getFrame().settled, false);
  assert.deepEqual(presenter.getFrame().view?.legalIntents, [playCard(1)]);
  assert.equal(presenter.getFrame().view?.currentPlayer, "p2");

  void presenter.receive(
    makeView(3, [], [1, 2], { lastViewEvents: [deal(2)] })
  );
  assert.deepEqual(
    presenter.getFrame().view?.legalIntents ?? [],
    [],
    "a newer state takes them back"
  );
  await transitions.finishAll();
  await done;
});

test("a move waiting for the server offers no intents until it is answered", async () => {
  const { presenter } = setup();
  const play = {
    type: "move" as const,
    gameId: "g1",
    playerId: "p2",
    fromPileId: "hand-p2",
    toPileId: "deck",
    cardId: 1,
  };
  await presenter.receive(makeView(1, [2], [1], { legalIntents: [play] }));

  presenter.applyOptimisticMove(
    {
      gameId: "g1",
      playerId: "p2",
      fromPileId: "hand-p2",
      toPileId: "deck",
      cardId: 1,
    },
    [1]
  );
  assert.deepEqual(cardsIn(presenter.getFrame().view, "deck"), [2, 1]);
  assert.deepEqual(presenter.getFrame().view?.legalIntents, []);

  presenter.rollback();
  assert.deepEqual(presenter.getFrame().view?.legalIntents, [play]);
});

test("an optimistic drag stays in place until the server confirms it", async () => {
  const { presenter, frames } = setup();
  await presenter.receive(makeView(1, [1, 2], []));

  presenter.applyOptimisticMove(
    {
      gameId: "g1",
      playerId: "p2",
      fromPileId: "deck",
      toPileId: "hand-p2",
      cardId: 1,
    },
    [1]
  );
  const dragFrame = frames.length - 1;
  assert.deepEqual(cardsIn(presenter.getFrame().view, "hand-p2"), [1]);

  await presenter.receive(
    makeView(2, [2], [1], {
      currentPlayer: "p1",
      lastViewEvents: [{ type: "set-current-player", player: "p1" }, deal(1)],
    })
  );

  for (const frame of frames.slice(dragFrame)) {
    assert.deepEqual(
      cardsIn(frame.view, "hand-p2"),
      [1],
      "the dragged card never snaps back to the deck"
    );
  }
  assert.equal(presenter.getFrame().view?.stateVersion, 2);
});

test("cards moving to a pile drawn off the layout travel there, not to the header", async () => {
  const won = (stateVersion: number, deck: number[], taken: number[]) =>
    makeView(stateVersion, deck, [], {
      piles: [pile("deck", deck), pile("won-p2", taken, "p2")],
    });
  const take: ViewEventPayload = {
    type: "move-cards",
    fromPileId: "deck",
    toPileId: "won-p2",
    cardIds: [1],
  };
  const headerCards = async (drawn?: ReadonlySet<string>) => {
    const { presenter, frames } = setup({ drawnOffLayoutPileIds: drawn });
    await presenter.receive(won(1, [1], []));
    await presenter.receive({
      ...won(2, [], [1]),
      lastViewEvents: [take],
    });
    return frames.flatMap((frame) =>
      frame.headerTransitionCards.map((card) => card.id)
    );
  };
  assert.ok((await headerCards()).includes(1), "off the layout: the header");
  assert.deepEqual(await headerCards(new Set(["won-p2"])), [], "at the seat");
});

for (const deckOnTable of [true, false]) {
  test(`next round gathers from the hand to the ${deckOnTable ? "stock" : "dealer"}`, async () => {
    const hand: [number, ...number[]] = [
      1,
      ...Array.from({ length: 12 }, (_, i) => i + 2),
    ];
    const layout = deckOnTable
      ? LAYOUT
      : { ...LAYOUT, zones: LAYOUT.zones.slice(1) };
    const { presenter, frames } = setup({ layout });
    const stock = { ...pile("deck", []), role: "stock" as const };
    await presenter.receive(
      makeView(1, [], hand, {
        piles: [stock, pile("hand-p2", hand, "p2")],
        rulesState: { hasDealt: false, dealNumber: 1 },
      })
    );
    await presenter.receive(
      makeView(2, hand, [], {
        piles: [
          { ...stock, cards: pile("deck", hand).cards },
          pile("hand-p2", [], "p2"),
        ],
        lastAction: { id: "s2", playerId: "p1", action: "start-game" },
        lastViewEvents: [
          {
            type: "move-cards",
            fromPileId: "hand-p2",
            toPileId: "deck",
            cardIds: hand,
          },
        ],
      })
    );
    const flight = frames.filter((frame) => frame.transitionCardIds?.size);
    assert.deepEqual(cardsIn(flight[0].view, "hand-p2"), hand);
    assert.deepEqual(flight[0].headerTransitionCards, []);
    const landing = flight.at(-1)!;
    const anchors = landing.headerTransitionCards.map((card) => card.id);
    assert.deepEqual(deckOnTable ? hand : anchors, [
      ...landing.transitionCardIds!,
    ]);
    assert.deepEqual(cardsIn(landing.view, "deck"), hand);
  });
}

test("next round gathers every pile's cards in one flight", async () => {
  const layout: GameLayout = {
    ...LAYOUT,
    rows: 3,
    zones: [
      ...LAYOUT.zones,
      { id: "zone-table", cell: { row: 2, col: 0 }, piles: ["table"] },
    ],
  };
  const types: (string | undefined)[] = [];
  const { presenter, frames } = setup({
    layout,
    transitions: {
      isAvailable: () => true,
      start: (update, type) => {
        types.push(type);
        update();
        return { finished: Promise.resolve() };
      },
    },
  });
  const stock = { ...pile("deck", []), role: "stock" as const };
  await presenter.receive(
    makeView(1, [], [1, 2], {
      piles: [stock, pile("hand-p2", [1, 2], "p2"), pile("table", [3, 4])],
      rulesState: { hasDealt: false, dealNumber: 1 },
    })
  );
  const gather = (
    from: string,
    cardIds: [number, ...number[]]
  ): ViewEventPayload => ({
    type: "move-cards",
    fromPileId: from,
    toPileId: "deck",
    cardIds,
  });
  await presenter.receive(
    makeView(2, [1, 2, 3, 4], [], {
      piles: [
        { ...stock, cards: pile("deck", [1, 2, 3, 4]).cards },
        pile("hand-p2", [], "p2"),
        pile("table", []),
      ],
      lastAction: { id: "s2", playerId: "p1", action: "start-game" },
      lastViewEvents: [gather("hand-p2", [1, 2]), gather("table", [3, 4])],
    })
  );
  assert.deepEqual(types, ["gather"], "one flight");
  const flight = frames.find((frame) => frame.transitionCardIds?.size);
  assert.deepEqual([...flight!.transitionCardIds!].sort(), [1, 2, 3, 4]);
  assert.deepEqual(cardsIn(presenter.getFrame().view, "deck"), [1, 2, 3, 4]);
});

test("a deal comes from the menu button even from a stock on the table; a draw comes from the stock", async () => {
  const fromHeader = async (lastAction?: GameView["lastAction"]) => {
    const { presenter, frames } = setup();
    await presenter.receive(makeView(1, [1, 2], []));
    await presenter.receive(
      makeView(2, [2], [1], { lastAction, lastViewEvents: [deal(1)] })
    );
    return frames.filter((frame) =>
      frame.headerTransitionCards.some((card) => card.id === 1)
    );
  };
  const dealt = await fromHeader({
    id: "s1",
    playerId: "p1",
    action: "start-game",
  });
  assert.ok(dealt.length > 0, "dealt: from the menu button");
  assert.ok(
    dealt.every((frame) => !cardsIn(frame.view, "deck").includes(1)),
    "the dealt card has left the stock, so it is drawn only once"
  );
  const stock = dealt[0].view?.piles.find((p) => p.id === "deck");
  assert.equal(stock?.totalCards, stock?.cards.length, "the stock's count");
  assert.deepEqual(await fromHeader(), [], "drawn: from the stock");
});

test("a transition names the cards that travel, apart from those making room", async () => {
  const { presenter, frames } = setup();
  await presenter.receive(makeView(1, [1, 2], []));
  await presenter.receive({
    ...makeView(2, [1], [2]),
    lastViewEvents: [deal(2)],
  });
  const travelling = frames.find((frame) => frame.movingCardIds?.size);
  assert.deepEqual([...(travelling?.movingCardIds ?? [])], [2]);
});

test("an invalid move rolls back to the last authoritative view", async () => {
  const { presenter } = setup();
  const authoritative = makeView(1, [1, 2], []);
  await presenter.receive(authoritative);

  presenter.applyOptimisticMove(
    {
      gameId: "g1",
      playerId: "p2",
      fromPileId: "deck",
      toPileId: "hand-p2",
      cardId: 2,
    },
    [2]
  );
  assert.deepEqual(cardsIn(presenter.getFrame().view, "deck"), [1]);

  presenter.rollback();
  const frame = presenter.getFrame();
  assert.deepEqual(cardsIn(frame.view, "deck"), [1, 2]);
  assert.deepEqual(cardsIn(frame.view, "hand-p2"), []);
  assert.equal(frame.transitionCardIds, null);
  assert.deepEqual(frame.headerTransitionCards, []);
});

test("announcements show one at a time, keep only the latest per anchor and last longer in bursts", async () => {
  const { presenter, clock } = setup();
  const announce = (
    text: string,
    anchor?: { type: "pile"; pileId: string }
  ): ViewEventPayload => ({ type: "announce", text, anchor });
  const shown = () =>
    presenter
      .getFrame()
      .floating.filter((item) => item.kind === "announcement");

  await presenter.receive(
    makeView(1, [1], [], {
      lastViewEvents: [
        announce("First"),
        announce("Deck  \n empty", { type: "pile", pileId: "deck" }),
        announce("Second"),
      ],
    })
  );
  assert.deepEqual(shown(), [], "announcements wait for the next frame");

  await clock.advance(16);
  const [deckNote] = shown();
  assert.equal(deckNote?.label, "Deck empty");
  assert.ok(
    deckNote?.kind === "announcement" && deckNote.durationMs >= 3200,
    "a burst gets the longer reading time"
  );

  presenter.completeFloating(deckNote!.id);
  assert.deepEqual(shown(), []);
  await clock.advance(ANNOUNCEMENT_CHAIN_GAP_MS);
  assert.deepEqual(
    shown().map((item) => item.label),
    ["Second"],
    "the stale screen announcement was replaced"
  );

  presenter.completeFloating(shown()[0].id);
  await clock.advance(1000);
  await presenter.receive(
    makeView(2, [1], [], { lastViewEvents: [announce("Hi")] })
  );
  await clock.advance(16);
  const [single] = shown();
  assert.ok(single?.kind === "announcement" && single.durationMs < 3200);
});

test("a newer announcement for the same anchor waits until the shown one has been readable", async () => {
  const { presenter, clock } = setup();
  const announce = (text: string): ViewEventPayload => ({
    type: "announce",
    text,
  });
  const shown = () =>
    presenter
      .getFrame()
      .floating.filter((item) => item.kind === "announcement")
      .map((item) => item.label);

  await presenter.receive(
    makeView(1, [1], [], { lastViewEvents: [announce("First")] })
  );
  await clock.advance(16);
  assert.deepEqual(shown(), ["First"]);

  await presenter.receive(
    makeView(2, [1], [], { lastViewEvents: [announce("Second")] })
  );
  await clock.advance(200);
  assert.deepEqual(shown(), ["First"], "not replaced at once");

  await clock.advance(ANNOUNCEMENT_MIN_VISIBLE_MS);
  assert.deepEqual(shown(), ["Second"]);
});

test("another player's action is highlighted and shown as a bubble by their seat", async () => {
  const { presenter, clock } = setup({ playerId: "p1" });
  await presenter.receive(makeView(1, [1], []));
  await presenter.receive(
    makeView(2, [1], [], {
      lastAction: { id: "a1", playerId: "p2", action: "pass", label: "Pass" },
    })
  );

  let frame = presenter.getFrame();
  assert.equal(frame.highlightedActionId, "pass");
  assert.deepEqual(frame.floating, [
    {
      id: frame.floating[0].id,
      kind: "action",
      label: "Pass",
      seatId: "p2",
    },
  ]);

  await clock.advance(ACTION_HIGHLIGHT_MS);
  frame = presenter.getFrame();
  assert.equal(frame.highlightedActionId, null);
  assert.equal(frame.floating.length, 1);

  await clock.advance(ACTION_BUBBLE_MS - ACTION_HIGHLIGHT_MS);
  assert.deepEqual(presenter.getFrame().floating, []);
});

test("another player's card move gets no bubble, as the card is seen moving", async () => {
  const { presenter } = setup({ playerId: "p1" });
  await presenter.receive(makeView(1, [1], []));
  await presenter.receive(
    makeView(2, [1], [], {
      lastAction: { id: "m1", playerId: "p2", action: "move", label: "10♣" },
    })
  );
  assert.deepEqual(presenter.getFrame().floating, []);
});

test("the viewer's own choice gets no bubble, as they made it", async () => {
  const { presenter } = setup({ playerId: "p1" });
  await presenter.receive(makeView(1, [1], []));
  await presenter.receive(
    makeView(2, [1], [], {
      lastAction: { id: "g1", playerId: "p1", action: "go", label: "Go" },
    })
  );
  assert.deepEqual(presenter.getFrame().floating, []);
});

test("another player's quiet choice gets no bubble, as it tells nothing", async () => {
  const { presenter } = setup({ playerId: "p1" });
  await presenter.receive(makeView(1, [1], []));
  await presenter.receive(
    makeView(2, [1], [], {
      lastAction: {
        id: "r1",
        playerId: "p2",
        action: "ready",
        label: "Ready",
        quiet: true,
      },
    })
  );
  assert.deepEqual(presenter.getFrame().floating, []);
});

test("a widget highlight lasts a fixed time and repeating it does not extend it", async () => {
  const { presenter, clock } = setup();
  presenter.highlightWidget("actions");
  await clock.advance(WIDGET_HIGHLIGHT_MS - 100);
  presenter.highlightWidget("actions");
  assert.equal(presenter.getFrame().highlightedWidget, "actions");
  await clock.advance(100);
  assert.equal(presenter.getFrame().highlightedWidget, null);
});

/** The dealt table shows under a busy prompt until the deal animation ends, then the prompt goes. */
function assertPromptHeldUntilDealSettles(
  frames: PresenterFrame[],
  mode: "first" | "next"
) {
  const dealtFrames = frames.filter(
    (frame) =>
      (frame.view?.rulesState as { hasDealt?: boolean } | undefined)
        ?.hasDealt === true
  );
  const settled = dealtFrames.at(-1);
  assert.deepEqual(settled?.startOverlay, { mode: "hidden", busy: false });
  assert.ok(
    dealtFrames.some(
      (frame) =>
        frame.startOverlay.mode === mode && frame.startOverlay.busy === true
    ),
    "the prompt stays up over the dealt table while the deal animates"
  );
}

test("restart then start keeps the first-deal prompt busy until the deal has animated", async () => {
  const transitions = new ManualTransitions();
  const { presenter, clock, frames } = setup({ transitions });
  await presenter.receive(
    makeView(1, [], [1, 2], { winner: "p2", rulesState: { hasDealt: true } })
  );
  const sent: number[] = [];

  presenter.startAfterRestart(() => sent.push(clock.now()));
  assert.deepEqual(presenter.getFrame().startOverlay, {
    mode: "hidden",
    busy: true,
  });

  // However long the server takes to reset, the deal waits for it: a start
  // that reached the server before the reset would be refused.
  await clock.advance(5000);
  assert.deepEqual(sent, [], "start-game waits for the restart to land");
  await presenter.receive(
    makeView(2, [1, 2], [], { rulesState: { hasDealt: false } })
  );
  assert.deepEqual(presenter.getFrame().startOverlay, {
    mode: "first",
    busy: true,
  });
  assert.deepEqual(sent, [5000], "sent once the reset game arrives");

  const dealing = presenter.receive(
    makeView(3, [], [1, 2], {
      lastAction: { id: "s1", playerId: "p1", action: "start-game" },
      lastViewEvents: [deal(1), deal(2)],
    })
  );
  await transitions.finishAll();
  await dealing;
  assertPromptHeldUntilDealSettles(frames, "first");
});

test("leaving the game cancels a start scheduled after a restart", async () => {
  const { presenter } = setup();
  let sent = 0;
  presenter.startAfterRestart(() => (sent += 1));
  presenter.clearStartGame();
  await presenter.receive(
    makeView(2, [1, 2], [], { rulesState: { hasDealt: false } })
  );
  assert.equal(sent, 0);
  assert.equal(presenter.getFrame().startOverlay.busy, false);
});

test("a start request that never gets an answer stops being busy after the timeout", async () => {
  const { presenter, clock } = setup();
  await presenter.receive(
    makeView(1, [1, 2], [], { rulesState: { hasDealt: false } })
  );

  presenter.markStartGamePending("first");
  await clock.advance(START_GAME_PENDING_TIMEOUT_MS - 1);
  assert.deepEqual(presenter.getFrame().startOverlay, {
    mode: "first",
    busy: true,
  });
  await clock.advance(1);
  assert.deepEqual(presenter.getFrame().startOverlay, {
    mode: "first",
    busy: false,
  });
});

test("the next-round prompt stays up while its deal is still animating", async () => {
  const transitions = new ManualTransitions();
  const { presenter, frames } = setup({ transitions });
  await presenter.receive(
    makeView(1, [1, 2], [], { rulesState: { hasDealt: false, roundNumber: 2 } })
  );
  assert.deepEqual(presenter.getFrame().startOverlay, {
    mode: "next",
    busy: false,
  });

  presenter.markStartGamePending("next");
  const dealing = presenter.receive(
    makeView(2, [], [1, 2], {
      rulesState: { hasDealt: true, roundNumber: 2 },
      lastAction: { id: "s2", playerId: "p1", action: "start-game" },
      lastViewEvents: [deal(1), deal(2)],
    })
  );
  await transitions.finishAll();
  await dealing;
  assertPromptHeldUntilDealSettles(frames, "next");
});

const unavailableTransitions: TransitionRunner = {
  isAvailable: () => false,
  start: () => null,
};

for (const animated of [true, false]) {
  const how = animated ? "animated" : "unanimated";
  const transitionsFor = () =>
    animated ? new ManualTransitions() : unavailableTransitions;
  const settle = async (
    transitions: TransitionRunner,
    dealing: Promise<void>
  ) => {
    if (transitions instanceof ManualTransitions) await transitions.finishAll();
    await dealing;
  };

  test(`an ${how} first deal of a new game clears the logs once`, async () => {
    const transitions = transitionsFor();
    const { presenter, logClears } = setup({ transitions });
    await presenter.receive(
      makeView(1, [1, 2], [], { rulesState: { hasDealt: false } })
    );
    const start = {
      lastAction: { id: "s1", playerId: "p1", action: "start-game" },
    };

    await settle(
      transitions,
      presenter.receive(
        makeView(2, [], [1, 2], {
          ...start,
          rulesState: { hasDealt: true, dealNumber: 1 },
          lastViewEvents: [deal(1), deal(2)],
        })
      )
    );
    await presenter.receive(
      makeView(3, [], [1, 2], {
        ...start,
        rulesState: { hasDealt: true, dealNumber: 1 },
      })
    );

    assert.equal(logClears(), 1);
  });

  test(`an ${how} next-round deal keeps the logs`, async () => {
    const transitions = transitionsFor();
    const { presenter, logClears } = setup({ transitions });
    await presenter.receive(
      makeView(1, [1, 2], [], {
        rulesState: { hasDealt: false, dealNumber: 1, scores: { p2: 5 } },
      })
    );

    await settle(
      transitions,
      presenter.receive(
        makeView(2, [], [1, 2], {
          lastAction: { id: "s2", playerId: "p1", action: "start-game" },
          rulesState: { hasDealt: true, dealNumber: 2, scores: { p2: 5 } },
          lastViewEvents: [deal(1), deal(2)],
        })
      )
    );

    assert.equal(logClears(), 0);
  });
}

test("every frame counts each pile's cards as it draws them", async () => {
  const { presenter, frames } = setup();
  const counted = (view: GameView): GameView => ({
    ...view,
    piles: view.piles.map((p) => ({ ...p, totalCards: p.cards.length })),
  });
  await presenter.receive(counted(makeView(1, [1, 2], [])));
  await presenter.receive(
    counted(makeView(2, [2], [1], { lastViewEvents: [deal(1)] }))
  );
  presenter.applyOptimisticMove(
    {
      gameId: "g1",
      playerId: "p2",
      fromPileId: "hand-p2",
      toPileId: "deck",
      cardId: 1,
    },
    [1]
  );

  await presenter.receive(
    counted(
      makeView(3, [2, 1], [], {
        lastViewEvents: [
          { type: "set-current-player", player: "p1" },
          {
            type: "move-cards",
            fromPileId: "hand-p2",
            toPileId: "deck",
            cardIds: [1],
          },
        ],
      })
    )
  );
  presenter.applyOptimisticMove(
    {
      gameId: "g1",
      playerId: "p2",
      fromPileId: "deck",
      toPileId: "hand-p2",
      cardId: 2,
    },
    [2, 1]
  );
  assert.deepEqual(
    presenter.getFrame().view?.piles.map((p) => p.totalCards),
    [0, 2]
  );
  presenter.rollback();
  assert.deepEqual(
    presenter.getFrame().view?.piles.map((p) => p.totalCards),
    [2, 0]
  );

  const stale = frames
    .flatMap((frame) => frame.view?.piles ?? [])
    .filter((p) => p.totalCards !== p.cards.length);
  assert.deepEqual(stale, []);
});

/** Two seats' hands, filled from the deck in the middle of a round. */
function twoHands(
  stateVersion: number,
  deck: number[],
  mine: number[],
  theirs: number[],
  extra: Partial<GameView> = {}
): GameView {
  return makeView(stateVersion, deck, [], {
    piles: [
      pile("deck", deck),
      { ...pile("hand-p1", mine, "p1"), role: "hand" },
      { ...pile("hand-p2", theirs, "p2"), role: "hand" },
    ],
    ...extra,
  });
}

const dealTo = (hand: string, cardId: number): ViewEventPayload => ({
  type: "move-cards",
  fromPileId: "deck",
  toPileId: hand,
  cardIds: [cardId],
});

const midRoundDeal = (stateVersion: number) =>
  twoHands(stateVersion, [], [1, 3], [2, 4], {
    lastAction: { id: "m1", playerId: "p2", action: "move" },
    lastViewEvents: [
      dealTo("hand-p1", 1),
      dealTo("hand-p2", 2),
      dealTo("hand-p1", 3),
      dealTo("hand-p2", 4),
    ],
  });

test("each dealt packet sounds on arrival and skipping silences the remaining cards", async () => {
  const transitions = new ManualTransitions();
  const { presenter, sounds } = setup({ transitions });
  await presenter.receive(twoHands(1, [1, 2, 3, 4], [], []));
  const done = presenter.receive(midRoundDeal(2));
  assert.deepEqual(sounds, []);
  transitions.pending.shift()!();
  await flushMicrotasks();
  assert.deepEqual(sounds, ["deal"]);
  presenter.requestSkip();
  await transitions.finishAll();
  await done;
  assert.deepEqual(sounds, ["deal"]);
});

test("a draw that turns over has one release and one reveal, even on a repeated view", async () => {
  const transitions = new ManualTransitions();
  const { presenter, sounds } = setup({ transitions });
  const start = twoHands(1, [1], [], []);
  start.piles[0].cards[0].faceDown = true;
  await presenter.receive(start);
  const drawn = twoHands(2, [], [], [1], { lastViewEvents: [deal(1)] });
  const done = presenter.receive(drawn);
  assert.deepEqual(sounds, ["lift"]);
  await transitions.finishAll();
  await done;
  assert.deepEqual(sounds, ["lift", "flip"]);
  const repeat = presenter.receive(drawn);
  await transitions.finishAll();
  await repeat;
  presenter.reset();
  await presenter.receive(drawn);
  assert.deepEqual(sounds, ["lift", "flip"]);
});

test("a visible hand turns together, while an off-screen hand stays quiet", async () => {
  const { presenter, sounds } = setup();
  const start = twoHands(1, [], [1], [2, 3]);
  for (const pile of start.piles) {
    for (const card of pile.cards) card.faceDown = true;
  }
  await presenter.receive(start);
  const reveal = (pileId: string): ViewEventPayload => ({
    type: "set-pile-visibility",
    pileId,
    visibility: "public",
  });
  const partlyShown = twoHands(2, [], [1], [2, 3], {
    lastViewEvents: [reveal("hand-p1")],
  });
  partlyShown.piles[2] = start.piles[2];
  await presenter.receive(partlyShown);
  assert.deepEqual(sounds, []);
  await presenter.receive(
    twoHands(3, [], [1], [2, 3], { lastViewEvents: [reveal("hand-p2")] })
  );
  assert.deepEqual(sounds, ["flip"]);
});

test("without browser transitions a visible packet still lands once", async () => {
  const { presenter, sounds } = setup({
    transitions: { isAvailable: () => false, start: () => null },
  });
  await presenter.receive(makeView(1, [1, 2], []));
  await presenter.receive(
    makeView(2, [], [1, 2], {
      lastViewEvents: [
        {
          type: "move-cards",
          fromPileId: "deck",
          toPileId: "hand-p2",
          cardIds: [1, 2],
        },
      ],
    })
  );
  assert.deepEqual(sounds, ["packet"]);
});

test("dropping a packet sounds once, without an echo on confirmation", async () => {
  const { presenter, sounds } = setup();
  await presenter.receive(makeView(1, [1, 2], []));
  presenter.applyOptimisticMove(
    {
      gameId: "g1",
      playerId: "p1",
      fromPileId: "deck",
      toPileId: "hand-p2",
      cardId: 1,
    },
    [1, 2]
  );
  assert.deepEqual(sounds, ["packet"]);
  await presenter.receive(
    makeView(2, [], [1, 2], {
      lastViewEvents: [
        {
          type: "move-cards",
          fromPileId: "deck",
          toPileId: "hand-p2",
          cardIds: [1, 2],
        },
      ],
    })
  );
  assert.deepEqual(sounds, ["packet"]);
});

test("a deal in the middle of a round shows as dealing, so it can be skipped", async () => {
  const transitions = new ManualTransitions();
  const { presenter } = setup({ transitions });
  await presenter.receive(twoHands(1, [1, 2, 3, 4], [], []));
  const done = presenter.receive(midRoundDeal(2));
  await flushMicrotasks();
  assert.equal(presenter.getFrame().startOverlay.busy, true);
  await transitions.finishAll();
  await done;
  assert.equal(presenter.getFrame().startOverlay.busy, false);
});

test("dealt cards fly faster than a draw and each flight has a destination", async () => {
  const flights: (string | undefined)[] = [];
  const { presenter, durations } = setup({
    transitions: {
      isAvailable: () => true,
      start(update, motion) {
        flights.push(motion);
        update();
        return { finished: Promise.resolve() };
      },
    },
  });
  await presenter.receive(twoHands(1, [1, 2, 3, 4, 5], [], []));
  await presenter.receive(
    twoHands(2, [1, 2, 3, 4], [], [5], {
      lastViewEvents: [deal(5)],
    })
  );
  const draw = durations.at(-1)!;
  await presenter.receive(
    twoHands(3, [], [1, 3], [5, 2, 4], {
      lastViewEvents: midRoundDeal(3).lastViewEvents,
    })
  );
  assert.ok(durations.at(-1)! > 0 && durations.at(-1)! < draw);
  assert.deepEqual(flights, ["receive-card", "deal", "deal", "deal", "deal"]);
});

test("plays waiting behind one another travel at the same pace as a single play", async () => {
  const transitions = new ManualTransitions();
  const { presenter, durations } = setup({ transitions });
  const cards = [1, 2, 3, 4, 5, 6];
  const first = presenter.receive(makeView(1, cards, []));
  await transitions.finishAll();
  await first;
  durations.length = 0;
  const plays = cards.map((cardId, i) =>
    presenter.receive(
      makeView(i + 2, cards.slice(i + 1), cards.slice(0, i + 1), {
        lastViewEvents: [deal(cardId)],
      })
    )
  );
  await transitions.finishAll();
  await Promise.all(plays);
  assert.equal(durations.length, cards.length);
  assert.ok(durations[0] > 0);
  assert.deepEqual(new Set(durations), new Set([durations[0]]));
});

test("with reduced motion, cards that land and are taken away by the same move rest first", async () => {
  let flights = 0;
  const { presenter, clock } = setup({
    reducedMotion: true,
    transitions: {
      isAvailable: () => true,
      start(update) {
        flights += 1;
        update();
        return { finished: Promise.resolve() };
      },
    },
  });
  await presenter.receive(makeView(1, [1], [2]));
  // The last card of a trick lands, and the same move takes the trick.
  const shown = presenter.receive(
    makeView(2, [1, 2], [], {
      lastViewEvents: [
        {
          type: "move-cards",
          fromPileId: "deck",
          toPileId: "hand-p2",
          cardIds: [1],
        },
        {
          type: "move-cards",
          fromPileId: "hand-p2",
          toPileId: "deck",
          cardIds: [2, 1],
        },
      ],
    })
  );
  await flushMicrotasks();
  assert.equal(flights, 1);
  await clock.advance(SHOWN_BEFORE_TAKEN_MS - 1);
  assert.equal(flights, 1, "the landed cards are still at rest");
  await clock.advance(1);
  await shown;
  assert.equal(flights, 2);
});

test("cards that land and are taken away by the same move set off slowly at once", async () => {
  const types: (string | undefined)[] = [];
  const { presenter, durations } = setup({
    transitions: {
      isAvailable: () => true,
      start(update, type) {
        types.push(type);
        update();
        return { finished: Promise.resolve() };
      },
    },
  });
  await presenter.receive(makeView(1, [1], [2]));
  durations.length = 0;
  await presenter.receive(
    makeView(2, [1, 2], [], {
      lastViewEvents: [
        {
          type: "move-cards",
          fromPileId: "deck",
          toPileId: "hand-p2",
          cardIds: [1],
        },
        {
          type: "move-cards",
          fromPileId: "hand-p2",
          toPileId: "deck",
          cardIds: [2, 1],
        },
      ],
    })
  );
  assert.deepEqual(types, ["play-card", "linger"]);
  const travel = durations[0];
  assert.ok(durations.includes(travel + SHOWN_BEFORE_TAKEN_MS));
  assert.equal(
    durations.at(-1),
    travel,
    "later moves travel at the usual pace"
  );
});

test("cards taken away by a move other than the one that landed them go at once", async () => {
  let flights = 0;
  const { presenter } = setup({
    transitions: {
      isAvailable: () => true,
      start(update) {
        flights += 1;
        update();
        return { finished: Promise.resolve() };
      },
    },
  });
  await presenter.receive(makeView(1, [1], [2]));
  await presenter.receive(
    makeView(2, [2], [1], {
      lastViewEvents: [
        {
          type: "move-cards",
          fromPileId: "deck",
          toPileId: "hand-p2",
          cardIds: [1],
        },
        {
          type: "move-cards",
          fromPileId: "hand-p2",
          toPileId: "deck",
          cardIds: [2],
        },
      ],
    })
  );
  assert.equal(flights, 2);
});

test("with deals skipped, dealt cards land at once", async () => {
  let started = 0;
  const transitions: TransitionRunner = {
    isAvailable: () => true,
    start: (update) => {
      started += 1;
      update();
      return { finished: Promise.resolve() };
    },
  };
  const { presenter, sounds } = setup({ transitions, skipDeals: true });
  await presenter.receive(twoHands(1, [1, 2, 3, 4], [], []));
  const before = started;
  await presenter.receive(midRoundDeal(2));
  assert.deepEqual(sounds, []);
  assert.ok(started - before <= 1, `${started - before} cards flew`);
  const view = presenter.getFrame().view;
  assert.deepEqual(cardsIn(view, "hand-p1"), [1, 3]);
  assert.deepEqual(cardsIn(view, "hand-p2"), [2, 4]);
});

test("before the layout loads, nothing is drawn to fly, so a deal lands at once", async () => {
  let started = 0;
  const transitions: TransitionRunner = {
    isAvailable: () => true,
    start: (update) => {
      started += 1;
      update();
      return { finished: Promise.resolve() };
    },
  };
  const { presenter } = setup({ transitions, layout: null });
  await presenter.receive(twoHands(1, [1, 2, 3, 4], [], []));
  await presenter.receive(midRoundDeal(2));
  assert.equal(started, 0);
  assert.deepEqual(cardsIn(presenter.getFrame().view, "hand-p2"), [2, 4]);
});

const scoreAt = (pileId: string, text: string): ViewEventPayload => ({
  type: "announce",
  text,
  anchor: { type: "pile", pileId },
  announceKind: "score",
});

const counted = () =>
  makeView(2, [1], [], {
    lastViewEvents: [
      scoreAt("hand-p2", "P2 hand: 8 pts"),
      scoreAt("deck", "P2 crib: 4 pts"),
    ],
  });

test("scores a move gives in parts are counted one by one, by their cards", async () => {
  const { presenter, clock } = setup();
  await presenter.receive(makeView(1, [1], []));
  await presenter.receive(counted());
  const frame = () => presenter.getFrame();
  assert.equal(frame().count?.index, 1);
  assert.deepEqual(
    frame().floating.map((item) => item.label),
    ["P2 hand: 8 pts"],
    "the first part only, not a passing bubble for each"
  );
  await clock.advance(COUNT_STEP_MS);
  assert.equal(frame().count?.index, 1, "it waits for the player");
  presenter.countToggle();
  await clock.advance(COUNT_STEP_MS);
  assert.equal(frame().count?.index, 2);
  assert.equal(frame().count?.playing, false, "it stops on the last part");
  presenter.countBack();
  assert.equal(frame().count?.index, 1);
  presenter.countNext();
  presenter.countNext();
  assert.equal(frame().count, null, "past the last part, the count is done");
  assert.deepEqual(frame().floating, []);
});

test("a single score is not a count", async () => {
  const { presenter } = setup();
  await presenter.receive(makeView(1, [1], []));
  await presenter.receive(
    makeView(2, [1], [], { lastViewEvents: [scoreAt("deck", "4 pts")] })
  );
  assert.equal(presenter.getFrame().count, null);
});

test("a public choice sounds once, quiet choices and reconnects stay silent", async () => {
  const { presenter, sounds } = setup();
  const choice = { id: "a1", playerId: "p2", action: "pass", label: "Pass" };
  await presenter.receive(makeView(1, [], []));
  await presenter.receive(makeView(2, [], [], { lastAction: choice }));
  await presenter.receive(makeView(2, [], [], { lastAction: choice }));
  await presenter.receive(
    makeView(3, [], [], { lastAction: { ...choice, id: "a2", quiet: true } })
  );
  await presenter.receive(
    makeView(4, [], [], { lastAction: { ...choice, id: "a3", playerId: "p1" } })
  );
  assert.deepEqual(sounds, ["action"]);
});

test("a wait ends with one turn cue when the viewer can act", async () => {
  const { presenter, sounds, clock } = setup();
  await presenter.receive(makeView(1, [], []));
  await clock.advance(4000);
  const mine = makeView(2, [], [], {
    currentPlayer: "p1",
    lastViewEvents: [{ type: "set-current-player", player: "p1" }],
    legalIntents: [
      { type: "action", gameId: "g1", playerId: "p1", action: "go" },
    ],
  });
  await presenter.receive(mine);
  await presenter.receive({ ...mine, stateVersion: 3 });
  assert.deepEqual(sounds, ["turn"]);
});

test("a round ends once and the result waits for the last score", async () => {
  const { presenter, sounds } = setup();
  await presenter.receive(makeView(1, [], []));
  const next = makeView(2, [], [], {
    rulesState: { hasDealt: false, dealNumber: 1 },
    lastAction: { id: "a1", action: "move", playerId: "p1" },
  });
  await presenter.receive(next);
  await presenter.receive(next);
  assert.deepEqual(sounds, ["round"]);
  await presenter.receive(makeView(3, [1], []));
  const won = {
    ...counted(),
    stateVersion: 4,
    outcome: { kind: "won" as const, winners: ["p1"] },
  };
  await presenter.receive(won);
  assert.deepEqual(sounds, ["round"]);
  presenter.countDone();
  assert.deepEqual(sounds, ["round", "win"]);
  await presenter.receive(won);
  presenter.reset();
  await presenter.receive(won);
  presenter.countDone();
  assert.deepEqual(sounds, ["round", "win"]);
});

test("losing, a tie and a team label never signal a personal win", async () => {
  for (const outcome of [
    { kind: "lost" as const, losers: ["p1"] },
    { kind: "tie" as const },
    { kind: "won" as const, winners: ["team"] },
  ]) {
    const { presenter, sounds } = setup();
    await presenter.receive(makeView(1, [], []));
    await presenter.receive(
      makeView(2, [], [], {
        outcome,
        lastAction: { id: "m1", action: "move", playerId: "p2" },
      })
    );
    assert.deepEqual(sounds, ["finish"]);
  }
});

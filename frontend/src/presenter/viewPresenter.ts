import type {
  CardView,
  FatalErrorEvent,
  GameLayout,
  GameView,
  PileRole,
  ViewEventPayload,
} from "../../../shared/schemas";
import {
  applyMoveRevealToView,
  applyOptimisticDragMove,
  applyViewEventToView,
  collectDuplicateCardIds,
  getCardViewsForIds,
  withCards,
  type PendingDragMove,
} from "../utils/gameViewEvents";
import {
  didPileOrderChange,
  shouldAnimatePileReflow,
  sortViewPiles,
} from "../utils/pileTransitions";
import type { Text } from "../../../shared/phrase";
import { sameText } from "../i18n/gameText";
import {
  GATHER_MS,
  SHOWN_BEFORE_TAKEN_MS,
  cardTravelMs,
} from "../utils/animationTimings";
import { createPayloadQueue } from "./payloadQueue";
import { outcomeOf, seatResult } from "../../../shared/outcome";
import { describeLifecycle } from "../../../shared/lifecycle";
import {
  createAnnouncementQueue,
  type ActiveAnnouncement,
} from "./announcementQueue";
import {
  bubbleFor,
  createActionBubbles,
  createFloatingList,
  type FloatingDecoration,
} from "./floating";
import { createScoreCount, type ScoreCount } from "./scoreCount";
import { createSkipWait } from "./skipWait";
import {
  createStartGameProgress,
  dealsCards,
  deriveStartOverlay,
  type StartOverlay,
} from "./startGameProgress";
import type {
  CardMotion,
  PresenterClock,
  PresenterContext,
  PresenterEffects,
  TableSound,
  TransitionRunner,
} from "./ports";

export type HighlightedWidget = "actions" | "scoreboards";

export type PresenterFrame = {
  view: GameView | null;
  /**
   * The newest state received, which the frames shown may still be catching
   * up to: what the table is heading for, to say, never to act on.
   */
  latestView: GameView | null;
  transitionCardIds: Set<number> | null;
  /**
   * Of the cards in the transition, those that travel (rather than shift
   * within their pile); they are drawn above the rest while they fly.
   */
  movingCardIds: Set<number> | null;
  headerTransitionCards: CardView[];
  fatalError: Pick<FatalErrorEvent, "message" | "source"> | null;
  highlightedActionId: string | null;
  highlightedActionLabel: Text | null;
  highlightedScoreboardCells: Record<string, string[]>;
  highlightedWidget: HighlightedWidget | null;
  startOverlay: StartOverlay;
  floating: FloatingDecoration[];
  /** A count under way, or null. */
  count: ScoreCount | null;
  /** Every state received so far is shown and nothing is animating. */
  settled: boolean;
};

export type ViewPresenterDeps = {
  clock: PresenterClock;
  transitions: TransitionRunner;
  effects: PresenterEffects;
  getContext: () => PresenterContext;
  /** `sync` asks the adapter to commit before returning (needed inside view transitions). */
  render: (frame: PresenterFrame, options: { sync: boolean }) => void;
  createId?: () => string;
};

export type ViewPresenter = ReturnType<typeof createViewPresenter>;

export const ACTION_HIGHLIGHT_MS = 900;
export const WIDGET_HIGHLIGHT_MS = 1200;

const MAX_TRANSITION_CARDS_PER_PILE = 24;
const MAX_TRANSITION_CARDS = 80;
const MAX_HEADER_TRANSITION_CARDS = 8;
const MAX_BACKLOG_FOR_SCORE_HIGHLIGHTS = 6;

const INITIAL_FRAME: PresenterFrame = {
  view: null,
  latestView: null,
  transitionCardIds: null,
  movingCardIds: null,
  headerTransitionCards: [],
  fatalError: null,
  highlightedActionId: null,
  highlightedActionLabel: null,
  highlightedScoreboardCells: {},
  highlightedWidget: null,
  startOverlay: { mode: "hidden", busy: false },
  floating: [],
  count: null,
  settled: true,
};

function cardMotion(
  destination: PileRole | undefined,
  dealing: boolean,
  count: number
): CardMotion {
  if (destination === "stock" || destination === "won") return "gather";
  if (dealing) return "deal";
  if (destination === "hand") return "receive-card";
  return count > 1 ? "place-packet" : "play-card";
}

/**
 * Whether the next card move after `index` takes away cards that the move at
 * `index` has just landed, so they would leave before they were seen at rest.
 */
function takenAgainNext(events: ViewEventPayload[], index: number): boolean {
  const landed = events[index];
  if (landed.type !== "move-cards") return false;
  const next = events
    .slice(index + 1)
    .find((event) => event.type === "move-cards" && event.cardIds.length > 0);
  return (
    next?.type === "move-cards" &&
    next.fromPileId === landed.toPileId &&
    next.fromPileId !== next.toPileId &&
    landed.cardIds.some((cardId) => next.cardIds.includes(cardId))
  );
}

function landing(motion: CardMotion, turnsOver: boolean): TableSound {
  if (motion === "deal") return "deal";
  if (motion === "gather" || motion === "place-packet") return "packet";
  if (turnsOver) return "flip";
  return motion === "receive-card" ? "tuck" : "land";
}

function diffScoreboardCells(
  prevView: GameView,
  nextView: GameView
): Record<string, string[]> | null {
  const prevById = new Map(prevView.scoreboards.map((sb) => [sb.id, sb]));
  const highlights: Record<string, string[]> = {};

  for (const nextSb of nextView.scoreboards) {
    const prevSb = prevById.get(nextSb.id);
    if (!prevSb) continue;

    const prevTextByPos = new Map<string, Text>();
    for (const cell of prevSb.cells) {
      prevTextByPos.set(`${cell.row}:${cell.col}`, cell.text);
    }

    const changed: string[] = [];
    for (const cell of nextSb.cells) {
      const prevText = prevTextByPos.get(`${cell.row}:${cell.col}`);
      if (prevText !== undefined && !sameText(prevText, cell.text)) {
        changed.push(`${nextSb.id}:${cell.row}:${cell.col}`);
      }
    }
    if (changed.length > 0) {
      highlights[nextSb.id] = changed;
    }
  }

  return Object.keys(highlights).length > 0 ? highlights : null;
}

function moveCardsToPile(
  view: GameView,
  fromPileId: string,
  toPileId: string,
  cardIds: number[]
): GameView {
  const source = view.piles.find((p) => p.id === fromPileId);
  const target = view.piles.find((p) => p.id === toPileId);
  if (!source || !target) return view;

  const remaining = [...source.cards];
  const moved: CardView[] = [];
  for (const cardId of cardIds) {
    const index = remaining.findIndex((c) => c.id === cardId);
    if (index !== -1) {
      moved.push(...remaining.splice(index, 1));
    }
  }

  return {
    ...view,
    piles: view.piles.map((pile) => {
      if (pile.id === fromPileId) return withCards(pile, remaining);
      if (pile.id === toPileId) {
        return withCards(pile, [...pile.cards, ...moved]);
      }
      return pile;
    }),
  };
}

/**
 * Turns authoritative state payloads and local intents into the frames the UI
 * renders. Payloads are processed one at a time: each one replays its
 * `lastViewEvents` on top of the previously shown view so card moves can be
 * animated, then settles on the authoritative view.
 */
export function createViewPresenter(deps: ViewPresenterDeps) {
  const { clock, transitions, effects, getContext, render } = deps;
  let idCounter = 0;
  const createId = deps.createId ?? (() => `p${++idCounter}`);

  let frame: PresenterFrame = INITIAL_FRAME;
  let lastAuthoritativeView: GameView | null = null;
  let pendingDragMove: PendingDragMove | null = null;
  let waitingSince = clock.now();
  let afterCount: TableSound | undefined;
  // Bumped by reset(); work started under an older generation stops rendering.
  let announcement: ActiveAnnouncement | null = null;
  const refresh = () => commit({}, false);
  const skip = createSkipWait(clock);
  const startGame = createStartGameProgress({ clock, onChange: refresh });
  const scoreCount = createScoreCount({ clock, onChange: refresh });
  const actionBubbles = createActionBubbles({
    clock,
    createId,
    onChange: refresh,
  });
  const floatingDecorations = createFloatingList();

  const timers = {
    actionHighlight: null as number | null,
    widgetHighlight: null as number | null,
  };

  let layoutCache: {
    layout: GameLayout | null;
    extra: ReadonlySet<string> | undefined;
    visiblePileIds: Set<string>;
  } | null = null;

  const getLayoutInfo = (
    layout: GameLayout | null,
    extra?: ReadonlySet<string>
  ) => {
    if (
      !layoutCache ||
      layoutCache.layout !== layout ||
      layoutCache.extra !== extra
    ) {
      layoutCache = {
        layout,
        extra,
        visiblePileIds: new Set([
          ...(layout?.zones.flatMap((zone) => zone.piles) ?? []),
          ...(extra ?? []),
        ]),
      };
    }
    return layoutCache;
  };

  const clearTimer = (key: keyof typeof timers) => {
    const handle = timers[key];
    if (handle !== null) {
      clock.clearTimeout(handle);
      timers[key] = null;
    }
  };

  const isIdle = () => payloads.isIdle();
  const NO_INTENTS: NonNullable<GameView["legalIntents"]> = [];
  const intentViews = new WeakMap<
    GameView,
    { intents: unknown; view: GameView }
  >();
  const intentOrigin = new WeakMap<GameView, GameView>();
  // While the newest state's last move is still travelling, the player may
  // already act on that state; set only by the payload that is the newest.
  let tailView: GameView | null = null;
  // A frame shown while the table catches up is older than the server's
  // state, so a card picked from it would be refused; only an idle
  // presenter's view, or the newest state's tail, offers intents.
  const interactiveOnlyWhenIdle = (view: GameView | null) => {
    if (!view || isIdle()) return view;
    const raw = intentOrigin.get(view) ?? view;
    const tail = payloads.hasNoBacklog() ? tailView : null;
    const intents = tail?.legalIntents ?? NO_INTENTS;
    // The turn check on a quick tap must use the same state as the cards
    // offered for play, even while the last card is still travelling.
    const currentPlayer =
      tail && intents.length ? tail.currentPlayer : raw.currentPlayer;
    if (raw.currentPlayer === currentPlayer && raw.legalIntents === intents)
      return raw;
    if (!raw.legalIntents?.length && !intents.length) return raw;
    const cached = intentViews.get(raw);
    if (
      cached?.intents === intents &&
      cached.view.currentPlayer === currentPlayer
    )
      return cached.view;
    const result = { ...raw, currentPlayer, legalIntents: intents };
    intentViews.set(raw, { intents, view: result });
    intentOrigin.set(result, raw);
    return result;
  };

  function commit(patch: Partial<PresenterFrame>, sync: boolean) {
    const next = { ...frame, ...patch };
    next.view = interactiveOnlyWhenIdle(next.view);
    if (patch.view !== undefined && patch.view !== frame.view) {
      actionBubbles.noteView(patch.view, getContext().playerId);
    }
    const count = scoreCount.current();
    next.floating = floatingDecorations(
      actionBubbles.current(),
      announcement,
      count
    );
    next.count = count;
    if (!count && afterCount) {
      effects.playSound(afterCount);
      afterCount = undefined;
    }
    next.settled = isIdle();
    const overlay = deriveStartOverlay(next.view, startGame.current());
    if (
      overlay.mode !== frame.startOverlay.mode ||
      overlay.busy !== frame.startOverlay.busy
    ) {
      next.startOverlay = overlay;
    }
    frame = next;
    render(frame, { sync });
  }

  const announcements = createAnnouncementQueue({
    clock,
    createId,
    onChange: (active) => {
      announcement = active;
      commit({}, false);
    },
  });

  const queueAnnouncements = (events: ViewEventPayload[]) => {
    for (const event of events) {
      if (event.type === "announce") {
        announcements.push(event);
      }
    }
  };

  const scheduleClearHighlights = () => {
    clearTimer("actionHighlight");
    timers.actionHighlight = clock.setTimeout(() => {
      timers.actionHighlight = null;
      commit(
        {
          highlightedActionId: null,
          highlightedActionLabel: null,
          highlightedScoreboardCells: {},
        },
        false
      );
    }, ACTION_HIGHLIGHT_MS);
  };

  const sortForDisplay = (view: GameView, context: PresenterContext) =>
    sortViewPiles(
      view,
      context.layout,
      context.pileSortSelections,
      context.playerId
    );

  async function processPayload(
    payload: GameView,
    payloadGeneration: number,
    remainingInQueue: number
  ) {
    const isStale = () => payloadGeneration !== payloads.generation();
    const context = getContext();
    const { visiblePileIds } = getLayoutInfo(
      context.layout,
      context.drawnOffLayoutPileIds
    );
    let prevView = lastAuthoritativeView;
    const events = payload.lastViewEvents ?? [];
    const pendingMove =
      pendingDragMove && pendingDragMove.gameId === payload.gameId
        ? pendingDragMove
        : null;
    let confirmedDrop: ViewEventPayload | undefined;
    if (pendingMove) {
      pendingDragMove = null;
      confirmedDrop = events.find(
        (event) =>
          event.type === "move-cards" &&
          event.fromPileId === pendingMove.fromPileId &&
          event.toPileId === pendingMove.toPileId &&
          event.cardIds.includes(pendingMove.cardId)
      );
      if (prevView && confirmedDrop) {
        // Replay from the dragged position so unrelated events don't snap the
        // card back before its own move event is applied.
        prevView = sortForDisplay(
          applyOptimisticDragMove(prevView, pendingMove),
          context
        );
      }
    }

    // A snapshot on (re)joining has no movement to hear.
    const audible =
      prevView?.gameId === payload.gameId &&
      (payload.stateVersion === undefined ||
        payload.stateVersion > (prevView.stateVersion ?? -1)) &&
      context.layout !== null &&
      !context.isModalOverlayOpen;
    const lastAction = payload.lastAction;
    const isStartGameAction = lastAction?.action === "start-game";
    // A later deal, as a new hand dealt in the middle of a round, shows
    // and skips like the first.
    const isDealing = isStartGameAction || dealsCards(payload, events);
    const finishStartGameAnimation = () => {
      if (isDealing && startGame.finishDeal(lastAction?.id)) skip.clear();
    };

    if (isStartGameAction) {
      // Logs carry over between rounds. Decide from the table before the
      // start so the outcome doesn't depend on whether the deal animates.
      if (
        prevView &&
        !startGame.isShowing(lastAction?.id) &&
        !describeLifecycle(prevView).isContinuation
      ) {
        effects.clearLogs();
      }
    }
    if (isDealing) startGame.beginDeal(lastAction?.id, isStartGameAction);
    if (isDealing && context.skipDeals) skip.skipFromNow();
    const duration = skip.isRequested() ? 0 : cardTravelMs(isDealing);
    effects.setTransitionDuration(duration);

    const fatalError = payload.lastFatalErrors?.[0];
    commit(
      {
        fatalError: fatalError
          ? { message: fatalError.message, source: fatalError.source }
          : null,
      },
      false
    );

    const animationEvents = events.filter(
      (event) => event.type !== "fatal-error"
    );
    const nextView = sortForDisplay(
      {
        ...payload,
        lastViewEvents: undefined,
        lastFatalErrors: undefined,
      },
      context
    );

    if (
      lastAction &&
      lastAction.action !== "start-game" &&
      context.playerId &&
      lastAction.playerId !== context.playerId
    ) {
      commit(
        {
          highlightedActionId: lastAction.action,
          highlightedActionLabel: lastAction.label ?? lastAction.action,
        },
        false
      );
    }

    const scoreboardHighlights =
      duration > 0 &&
      remainingInQueue <= MAX_BACKLOG_FOR_SCORE_HIGHLIGHTS &&
      prevView
        ? diffScoreboardCells(prevView, nextView)
        : null;
    const withScoreHighlights = (patch: Partial<PresenterFrame>) =>
      scoreboardHighlights
        ? {
            ...patch,
            highlightedScoreboardCells: {
              ...frame.highlightedScoreboardCells,
              ...scoreboardHighlights,
            },
          }
        : patch;

    const hasCardMoveEvent = animationEvents.some(
      (event) => event.type === "move-cards"
    );

    // Visibility-only changes are deferred to the authoritative frame.
    const turnsInPlace = (event: ViewEventPayload) => {
      if (
        event.type !== "set-pile-visibility" ||
        !visiblePileIds.has(event.pileId) ||
        context.outOfSightPileIds?.has(event.pileId)
      )
        return false;
      const before = lastAuthoritativeView?.piles.find(
        (p) => p.id === event.pileId
      );
      const after = nextView.piles.find((p) => p.id === event.pileId);
      return before?.cards.some((card) =>
        after?.cards.some(
          (other) => other.id === card.id && other.faceDown !== card.faceDown
        )
      );
    };

    const finalSound = (before: GameView): TableSound | undefined => {
      const me = context.playerId;
      const outcome = outcomeOf(nextView);
      if (outcome && !outcomeOf(before)) {
        const seats = nextView.seats?.map((seat) => seat.seatId) ?? [];
        return me && seatResult(outcome, me, seats) === "win"
          ? "win"
          : "finish";
      }
      if (
        describeLifecycle(before).hasDealt &&
        describeLifecycle(nextView).awaitingStart
      )
        return "round";
      if (events.some(turnsInPlace)) return "flip";
      if (isDealing || lastAction?.quiet) return;
      if (
        me &&
        nextView.currentPlayer === me &&
        before.currentPlayer !== me &&
        nextView.legalIntents?.length &&
        clock.now() - waitingSince >= 3000
      )
        return "turn";
      if (
        !hasCardMoveEvent &&
        bubbleFor(lastAction, before.lastAction?.id ?? null, me)
      )
        return "action";
    };

    const showFinalView = (sync: boolean) => {
      if (
        audible &&
        prevView &&
        !skip.isRequested() &&
        payloads.hasNoBacklog() &&
        (lastAction || events.length || scoreCount.current()?.index === 0)
      ) {
        afterCount = finalSound(prevView);
      }
      if (!prevView || prevView.currentPlayer === context.playerId || isDealing)
        waitingSince = clock.now();
      lastAuthoritativeView = nextView;
      commit(
        withScoreHighlights({
          view: nextView,
          transitionCardIds: null,
          headerTransitionCards: [],
        }),
        sync
      );
    };

    const applyImmediateView = (
      eventsToQueue: ViewEventPayload[] = animationEvents
    ) => {
      showFinalView(false);
      scheduleClearHighlights();
      skip.forgetTransition();
      queueAnnouncements(eventsToQueue);
      finishStartGameAnimation();
      if (skip.isRequested()) {
        skip.clear();
      }
    };

    const skipToFinal = (fromIndex: number) => {
      applyImmediateView(animationEvents.slice(fromIndex));
    };

    if (skip.isRequested()) {
      applyImmediateView();
      return;
    }

    // Overlay dialogs would be covered by the transition's top-layer snapshot.
    // Until the layout loads no pile is drawn, so a card would fly from or to
    // nowhere.
    const canAnimate =
      transitions.isAvailable() &&
      !context.isModalOverlayOpen &&
      context.layout !== null;
    if (!canAnimate && audible && hasCardMoveEvent) {
      // Browsers without View Transitions show the whole move at once.
      for (const event of animationEvents) {
        if (
          event.type !== "move-cards" ||
          event === confirmedDrop ||
          event.cardIds.length === 0 ||
          event.fromPileId === event.toPileId ||
          !(
            visiblePileIds.has(event.fromPileId) ||
            visiblePileIds.has(event.toPileId)
          )
        )
          continue;
        const role = nextView.piles.find((p) => p.id === event.toPileId)?.role;
        effects.playSound(
          landing(cardMotion(role, isDealing, event.cardIds.length), false)
        );
        break;
      }
    }

    if (
      !canAnimate ||
      !prevView ||
      animationEvents.length === 0 ||
      duration === 0 ||
      !hasCardMoveEvent
    ) {
      applyImmediateView();
      return;
    }

    // Setup phases only animate the deal itself.
    if (!describeLifecycle(prevView).hasDealt && !isStartGameAction) {
      applyImmediateView();
      return;
    }

    const isNextDeal =
      isStartGameAction && describeLifecycle(prevView).isContinuation;
    let workingView = prevView;
    // Resolve the deal's destinations before the first card moves.
    if (
      JSON.stringify(nextView.seatOrder) !== JSON.stringify(prevView.seatOrder)
    ) {
      workingView = { ...workingView, seatOrder: nextView.seatOrder };
      commit({ view: workingView }, true);
    }
    const flipPauseMs = effects.getFlipPauseMs();
    const lastMoveIndex = animationEvents.reduce(
      (last, event, index) =>
        event.type === "move-cards" && event.cardIds.length > 0 ? index : last,
      -1
    );
    let pendingFlipPause = false;
    let shuffled = false;
    // Cards just landed that the next move takes away rest this long; when
    // cards visibly travel, the rest becomes the slow start of that move.
    let lingerMs = 0;
    const lingers = !effects.reducedMotion() && transitions.isAvailable();
    // The moves from `start` on that take cards on the table back to the
    // stock, as a new round begins; they fly together.
    const gatherRun = (start: number) => {
      const run: Extract<ViewEventPayload, { type: "move-cards" }>[] = [];
      for (const event of animationEvents.slice(start)) {
        if (
          event.type !== "move-cards" ||
          event.cardIds.length === 0 ||
          event.fromPileId === event.toPileId ||
          nextView.piles.find((pile) => pile.id === event.toPileId)?.role !==
            "stock" ||
          ![event.fromPileId, event.toPileId].every(
            (pileId) =>
              visiblePileIds.has(pileId) &&
              !context.outOfSightPileIds?.has(pileId)
          )
        )
          break;
        run.push(event);
      }
      return run;
    };
    let alreadyLifted =
      lastAction?.action === "move" && lastAction.playerId === context.playerId;

    // Show the action bubble before the cards start moving.
    if (
      nextView.lastAction &&
      nextView.lastAction.id !== workingView.lastAction?.id
    ) {
      workingView = { ...workingView, lastAction: nextView.lastAction };
      commit({ view: workingView }, true);
    }

    for (let index = 0; index < animationEvents.length; index += 1) {
      if (skip.isRequested()) {
        skipToFinal(index);
        return;
      }
      const event = animationEvents[index];
      if (event.type !== "move-cards" || event.cardIds.length === 0) {
        workingView = sortForDisplay(
          applyViewEventToView(workingView, event, nextView, {
            animateOnlyCards: true,
          }),
          context
        );
        lastAuthoritativeView = workingView;
        commit(
          {
            view: workingView,
            transitionCardIds: null,
            headerTransitionCards: [],
          },
          true
        );

        if (event.type === "announce") {
          announcements.push(event);
        }
        continue;
      }

      const uniqueCardIds = Array.from(new Set(event.cardIds));
      const gathered = isNextDeal ? gatherRun(index) : [];
      if (gathered.length > 1) {
        if (lingerMs > 0) {
          await skip.wait(lingerMs);
          lingerMs = 0;
          if (isStale()) return;
          if (skip.isRequested()) {
            skipToFinal(index);
            return;
          }
        }
        let gatheredView = workingView;
        for (const move of gathered) {
          gatheredView = sortForDisplay(
            applyViewEventToView(gatheredView, move, nextView, {
              animateOnlyCards: true,
            }),
            context
          );
        }
        const cardIds = [...new Set(gathered.flatMap((move) => move.cardIds))];
        const lastIndex = index + gathered.length - 1;
        if (lastIndex === lastMoveIndex && remainingInQueue === 0) {
          tailView = nextView;
        }
        commit(
          {
            transitionCardIds: new Set(cardIds.slice(0, MAX_TRANSITION_CARDS)),
            movingCardIds: new Set(cardIds),
            headerTransitionCards: [],
          },
          true
        );
        if (audible) effects.playSound("sweep");
        effects.setTransitionDuration(GATHER_MS);
        const land = () => {
          workingView = gatheredView;
          lastAuthoritativeView = workingView;
          commit({ view: workingView }, true);
        };
        const transition = transitions.start(() => {
          if (!isStale()) land();
        }, "gather");
        if (transition) await skip.awaitTransition(transition);
        else land();
        effects.setTransitionDuration(duration);
        if (isStale()) return;
        if (skip.isRequested()) {
          skipToFinal(lastIndex + 1);
          return;
        }
        commit({ transitionCardIds: null }, true);
        for (const move of gathered) {
          workingView = sortForDisplay(
            applyMoveRevealToView(workingView, move, nextView),
            context
          );
        }
        lastAuthoritativeView = workingView;
        commit({ view: workingView }, true);
        if (audible) effects.playSound("packet");
        index = lastIndex;
        continue;
      }
      const movingIds = new Set<number>(uniqueCardIds);
      const nextWorkingView = sortForDisplay(
        applyViewEventToView(workingView, event, nextView, {
          animateOnlyCards: true,
        }),
        context
      );

      const destinationRole = nextWorkingView.piles.find(
        (pile) => pile.id === event.toPileId
      )?.role;
      const source = workingView.piles.find(
        (pile) => pile.id === event.fromPileId
      );
      // On confirmation a dragged card already sits in its destination.
      const travels =
        event.fromPileId !== event.toPileId &&
        source?.cards.some((card) => movingIds.has(card.id));
      const motion = travels
        ? cardMotion(destinationRole, isDealing, uniqueCardIds.length)
        : undefined;
      const linger = lingerMs;
      lingerMs = 0;
      if (linger > 0 && !motion) {
        await skip.wait(linger);
        if (isStale()) return;
        if (skip.isRequested()) {
          skipToFinal(index);
          return;
        }
      }
      const lingering = linger > 0 && !!motion;
      const isGather =
        isNextDeal &&
        event.fromPileId !== event.toPileId &&
        destinationRole === "stock";
      // Outgoing deals originate at the dealer. Gathered cards leave their piles.
      const isDealtFromTable =
        isStartGameAction && !isGather && visiblePileIds.has(event.fromPileId);
      if (isDealtFromTable) {
        workingView = {
          ...workingView,
          piles: workingView.piles.map((pile) =>
            pile.id === event.fromPileId
              ? withCards(
                  pile,
                  pile.cards.filter((card) => !movingIds.has(card.id))
                )
              : pile
          ),
        };
      }
      const fromVisible =
        visiblePileIds.has(event.fromPileId) && !isDealtFromTable;
      const toVisible = visiblePileIds.has(event.toPileId);
      // Represent a large packet at the dealer with the top few cards.
      const headerCards =
        fromVisible !== toVisible
          ? getCardViewsForIds(
              nextWorkingView,
              uniqueCardIds.slice(-MAX_HEADER_TRANSITION_CARDS)
            )
          : [];
      const entryCards = !fromVisible ? headerCards : [];
      const exitCards = !toVisible ? headerCards : [];
      const hasHeaderAnchors = entryCards.length > 0 || exitCards.length > 0;
      const duplicateIds = new Set<number>([
        ...collectDuplicateCardIds(workingView, entryCards, visiblePileIds),
        ...collectDuplicateCardIds(nextWorkingView, exitCards, visiblePileIds),
      ]);

      const flyingIds =
        fromVisible !== toVisible
          ? headerCards.map((card) => card.id)
          : uniqueCardIds;
      let transitionIds = new Set<number>(flyingIds);
      const addPileCards = (pileId: string) => {
        if (!visiblePileIds.has(pileId)) return;
        if (context.outOfSightPileIds?.has(pileId)) return;
        const pile = workingView.piles.find((p) => p.id === pileId);
        if (!pile || pile.cards.length > MAX_TRANSITION_CARDS_PER_PILE) return;
        if (!shouldAnimatePileReflow(pileId, workingView, context.layout)) {
          return;
        }
        if (!didPileOrderChange(pileId, workingView, nextWorkingView)) return;
        for (const card of pile.cards) {
          if (!movingIds.has(card.id)) transitionIds.add(card.id);
        }
      };
      addPileCards(event.fromPileId);
      addPileCards(event.toPileId);

      if (transitionIds.size > MAX_TRANSITION_CARDS) {
        transitionIds = new Set(flyingIds.slice(0, MAX_TRANSITION_CARDS));
      }
      if (duplicateIds.size > 0) {
        transitionIds = new Set(
          Array.from(transitionIds).filter((id) => !duplicateIds.has(id))
        );
      }

      if (index === lastMoveIndex && remainingInQueue === 0) {
        tailView = nextView;
      }
      commit(
        {
          ...(isDealtFromTable ? { view: workingView } : {}),
          transitionCardIds: transitionIds,
          movingCardIds: movingIds,
          headerTransitionCards: entryCards,
        },
        true
      );

      const heardMotion =
        audible && event !== confirmedDrop && (toVisible || fromVisible)
          ? motion
          : undefined;
      const departure: TableSound | undefined =
        heardMotion === "deal" && isStartGameAction && !shuffled
          ? "shuffle"
          : heardMotion === "gather"
            ? "sweep"
            : heardMotion && heardMotion !== "deal" && !alreadyLifted
              ? "lift"
              : undefined;
      if (departure === "shuffle") shuffled = true;
      alreadyLifted = false;
      // A lingering move is heard as its cards speed up, not as they stir.
      let departureTimer: number | null = null;
      if (departure && lingering) {
        departureTimer = clock.setTimeout(() => {
          departureTimer = null;
          if (!isStale()) effects.playSound(departure);
        }, linger);
      } else if (departure) {
        effects.playSound(departure);
      }
      if (lingering) effects.setTransitionDuration(duration + linger);

      const transition = transitions.start(
        () => {
          if (isStale()) return;
          workingView = nextWorkingView;
          lastAuthoritativeView = workingView;
          commit({ headerTransitionCards: exitCards, view: workingView }, true);
        },
        lingering ? "linger" : motion
      );
      if (!transition) {
        if (departureTimer !== null) clock.clearTimeout(departureTimer);
        if (lingering) effects.setTransitionDuration(duration);
        workingView = nextWorkingView;
        lastAuthoritativeView = workingView;
        commit(
          {
            transitionCardIds: null,
            headerTransitionCards: [],
            view: workingView,
          },
          true
        );
        continue;
      }

      await skip.awaitTransition(transition);
      if (departureTimer !== null) clock.clearTimeout(departureTimer);
      if (lingering) effects.setTransitionDuration(duration);
      if (isStale()) return;
      if (skip.isRequested()) {
        skipToFinal(index + 1);
        return;
      }

      commit({ transitionCardIds: null }, true);
      await skip.wait(0);
      if (isStale()) return;
      if (skip.isRequested()) {
        skipToFinal(index + 1);
        return;
      }

      const revealView = sortForDisplay(
        applyMoveRevealToView(workingView, event, nextView),
        context
      );
      const didReveal = revealView !== workingView;
      let hasFlip = false;
      if (didReveal) {
        const beforeCards = getCardViewsForIds(workingView, event.cardIds);
        const afterCards = getCardViewsForIds(revealView, event.cardIds);
        hasFlip = beforeCards.some((card, idx) => {
          const nextCard = afterCards[idx];
          return nextCard ? card.faceDown !== nextCard.faceDown : false;
        });
      }
      if (heardMotion) effects.playSound(landing(heardMotion, hasFlip));
      if (didReveal || hasHeaderAnchors) {
        const patch: Partial<PresenterFrame> = {};
        if (didReveal) {
          workingView = revealView;
          lastAuthoritativeView = workingView;
          patch.view = workingView;
        }
        if (hasHeaderAnchors) {
          patch.headerTransitionCards = [];
        }
        commit(patch, true);
      }
      if (hasFlip && flipPauseMs > 0) {
        if (index < lastMoveIndex) {
          await skip.wait(flipPauseMs);
          if (isStale()) return;
          if (skip.isRequested()) {
            skipToFinal(index + 1);
            return;
          }
        } else {
          pendingFlipPause = true;
        }
      }
      if (!isDealing && takenAgainNext(animationEvents, index)) {
        if (lingers) {
          lingerMs = SHOWN_BEFORE_TAKEN_MS;
        } else {
          await skip.wait(SHOWN_BEFORE_TAKEN_MS);
          if (isStale()) return;
          if (skip.isRequested()) {
            skipToFinal(index + 1);
            return;
          }
        }
      }
    }

    if (pendingFlipPause && flipPauseMs > 0) {
      await skip.wait(flipPauseMs);
      if (isStale()) return;
    }
    if (skip.isRequested()) {
      applyImmediateView([]);
      return;
    }

    // All cards have landed. A transition here would delay the next move
    // by the duration of a flight with no cards in it.
    showFinalView(true);
    scheduleClearHighlights();
    finishStartGameAnimation();
  }

  const payloads = createPayloadQueue<GameView>({
    take: (payload) => {
      const next = scoreCount.take(payload);
      tailView = null;
      return next;
    },
    show: (payload, { generation, remaining }) =>
      processPayload(payload, generation, remaining),
    shown: () => scoreCount.showPending(),
    stopped: () => {
      tailView = null;
    },
    drained: () => {
      if (
        lastAuthoritativeView &&
        frame.view &&
        intentOrigin.get(frame.view) === lastAuthoritativeView
      ) {
        commit({ view: lastAuthoritativeView }, false);
      } else if (!frame.settled && isIdle()) {
        commit({}, false);
      }
    },
  });

  return {
    getFrame: (): PresenterFrame => frame,

    /** Queue an authoritative state payload from the server. */
    receive(payload: GameView): Promise<void> {
      startGame.receive(payload);
      return payloads.push(payload, () =>
        commit({ latestView: payload }, false)
      );
    },

    /** Show a drag-and-drop move before the server confirms it. */
    applyOptimisticMove(move: PendingDragMove, cardIds: number[]) {
      pendingDragMove = move;
      if (!frame.view) return;
      const role = frame.view.piles.find(
        (pile) => pile.id === move.toPileId
      )?.role;
      effects.playSound(
        landing(cardMotion(role, false, cardIds.length), false)
      );
      // Until the server answers, the state after this move is unknown.
      commit(
        {
          view: {
            ...moveCardsToPile(
              frame.view,
              move.fromPileId,
              move.toPileId,
              cardIds
            ),
            legalIntents: [],
          },
        },
        false
      );
    },

    applyOptimisticReorder(pileId: string, fromIndex: number, toIndex: number) {
      const view = frame.view;
      const pile = view?.piles.find((p) => p.id === pileId);
      if (!view || !pile) return;
      const cards = [...pile.cards];
      const [card] = cards.splice(fromIndex, 1);
      cards.splice(toIndex, 0, card);
      commit(
        {
          view: {
            ...view,
            piles: view.piles.map((p) =>
              p.id === pileId ? { ...p, cards } : p
            ),
          },
        },
        false
      );
    },

    /** The server rejected the last move: return to the last authoritative view. */
    rollback() {
      pendingDragMove = null;
      commit(
        {
          ...(lastAuthoritativeView ? { view: lastAuthoritativeView } : {}),
          transitionCardIds: null,
          headerTransitionCards: [],
        },
        false
      );
    },

    /** The count's next step; past the last, the count is done. */
    countNext: scoreCount.next,

    countBack: scoreCount.back,

    /** Play the count on from here, or pause it; at its end, from the start. */
    countToggle: scoreCount.toggle,

    countDone: scoreCount.done,

    /** Jump the in-flight payload to its final view and drop older queued payloads. */
    requestSkip() {
      effects.stopSounds();
      effects.setTransitionDuration(0);
      payloads.keepNewest();
      skip.request();
    },

    /** The local player asked to deal; the prompt stays busy until the deal arrives or times out. */
    markStartGamePending: startGame.markPending,

    /** Deal the first hand of a just-restarted game; `start` sends the start-game intent. */
    startAfterRestart: startGame.startAfterRestart,

    /** The server rejected a command: stop waiting for a start and stop skipping. */
    cancelStartGameRequest() {
      startGame.cancel();
      skip.clear();
    },

    /** Forget start-game progress, e.g. when leaving the game. */
    clearStartGame() {
      skip.clear();
      startGame.clear();
    },

    highlightWidget(widget: HighlightedWidget) {
      if (frame.highlightedWidget === widget) return;
      clearTimer("widgetHighlight");
      timers.widgetHighlight = clock.setTimeout(() => {
        timers.widgetHighlight = null;
        commit({ highlightedWidget: null }, false);
      }, WIDGET_HIGHLIGHT_MS);
      commit({ highlightedWidget: widget }, false);
    },

    completeFloating(id: string) {
      if (actionBubbles.remove(id)) {
        commit({}, false);
        return;
      }
      announcements.complete(id);
    },

    /** Drop transient highlights and announcements, e.g. when the game changes. */
    clearDecorations() {
      clearTimer("actionHighlight");
      clearTimer("widgetHighlight");
      actionBubbles.clear();
      announcement = null;
      announcements.clear();
      commit(
        {
          highlightedActionId: null,
          highlightedActionLabel: null,
          highlightedScoreboardCells: {},
          highlightedWidget: null,
        },
        false
      );
    },

    /**
     * Forget the shown game entirely. Queued payloads are dropped and any
     * payload still animating stops rendering.
     */
    reset() {
      afterCount = undefined;
      effects.stopSounds();
      payloads.reset();
      lastAuthoritativeView = null;
      pendingDragMove = null;
      skip.cancel();
      commit(
        {
          view: null,
          latestView: null,
          transitionCardIds: null,
          headerTransitionCards: [],
        },
        false
      );
    },

    dispose() {
      clearTimer("actionHighlight");
      clearTimer("widgetHighlight");
      startGame.dispose();
      scoreCount.dispose();
      actionBubbles.dispose();
      skip.release();
    },
  };
}

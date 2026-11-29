import type { Text } from "../../../shared/phrase";
import type { AnnounceAnchor, GameView } from "../../../shared/schemas";
import type { ActiveAnnouncement } from "./announcementQueue";
import type { PresenterClock } from "./ports";
import type { ScoreCount } from "./scoreCount";

export type FloatingDecoration =
  | {
      id: string;
      kind: "action";
      label: Text;
      /** The seat that acted; the callout sits by its seat pod. */
      seatId: string;
    }
  | {
      id: string;
      kind: "announcement";
      label: Text;
      anchor?: AnnounceAnchor;
      durationMs: number;
      /** A step of a count: it stays until the count moves on. */
      steady?: boolean;
    };

export type ActionBubble = Extract<FloatingDecoration, { kind: "action" }>;

export const ACTION_BUBBLE_MS = 1600;

/**
 * The bubble for a view's last action, or null when it gets none: it was
 * bubbled already, a card move is seen as the card travels, and the viewer
 * made their own choice.
 */
export function bubbleFor(
  lastAction: GameView["lastAction"],
  lastBubbledActionId: string | null,
  viewerId: string | null | undefined
): Omit<ActionBubble, "id"> | null {
  if (!lastAction || lastAction.id === lastBubbledActionId) return null;
  if (
    lastAction.action === "start-game" ||
    lastAction.action === "move" ||
    lastAction.quiet ||
    lastAction.playerId === viewerId
  ) {
    return null;
  }
  return {
    kind: "action",
    label: lastAction.label ?? lastAction.action,
    seatId: lastAction.playerId,
  };
}

/**
 * Callouts for other players' choices, each shown for a while by the seat
 * that made it. `onChange` reports only a bubble that expires; one added
 * while a view is committed shows with that commit.
 */
export function createActionBubbles(options: {
  clock: PresenterClock;
  createId: () => string;
  onChange: () => void;
}) {
  const { clock, createId, onChange } = options;
  let bubbles: ActionBubble[] = [];
  let lastBubbledActionId: string | null = null;
  const timers = new Map<string, number>();

  const clearTimers = () => {
    for (const timer of timers.values()) clock.clearTimeout(timer);
    timers.clear();
  };

  const remove = (id: string): boolean => {
    if (!bubbles.some((bubble) => bubble.id === id)) return false;
    bubbles = bubbles.filter((bubble) => bubble.id !== id);
    const timer = timers.get(id);
    if (timer !== undefined) {
      clock.clearTimeout(timer);
      timers.delete(id);
    }
    return true;
  };

  return {
    current: () => bubbles,

    /** Adds a bubble for the shown view's last action if it needs one. */
    noteView(view: GameView | null, viewerId: string | null | undefined) {
      const lastAction = view?.lastAction;
      if (!view || !lastAction || lastAction.id === lastBubbledActionId) {
        return;
      }
      const bubble = bubbleFor(lastAction, lastBubbledActionId, viewerId);
      lastBubbledActionId = lastAction.id;
      if (!bubble) return;
      const id = createId();
      bubbles = [...bubbles, { id, ...bubble }];
      timers.set(
        id,
        clock.setTimeout(() => {
          timers.delete(id);
          if (remove(id)) onChange();
        }, ACTION_BUBBLE_MS)
      );
    },

    /** Removes a bubble whose callout finished; false when there is none. */
    remove,

    clear() {
      clearTimers();
      bubbles = [];
    },

    dispose: clearTimers,
  };
}

/**
 * Everything floating over the table: action bubbles, the announcement shown
 * and the count's step. Keeps the array identity stable while nothing
 * floating changed.
 */
export function createFloatingList() {
  let cache: {
    bubbles: readonly ActionBubble[];
    announcement: ActiveAnnouncement | null;
    count: ScoreCount | null;
    items: FloatingDecoration[];
  } | null = null;

  return (
    bubbles: readonly ActionBubble[],
    announcement: ActiveAnnouncement | null,
    count: ScoreCount | null
  ): FloatingDecoration[] => {
    if (
      cache?.bubbles !== bubbles ||
      cache.announcement !== announcement ||
      cache.count !== count
    ) {
      cache = {
        bubbles,
        announcement,
        count,
        items: floatingDecorations(bubbles, announcement, count),
      };
    }
    return cache.items;
  };
}

export function floatingDecorations(
  bubbles: readonly ActionBubble[],
  announcement: ActiveAnnouncement | null,
  count: ScoreCount | null
): FloatingDecoration[] {
  const step = count?.steps[count.index - 1];
  return [
    ...bubbles,
    ...(announcement
      ? [{ kind: "announcement" as const, ...announcement }]
      : []),
    ...(step && count
      ? [
          {
            id: `count-${count.index}`,
            kind: "announcement" as const,
            label: step.label,
            anchor: step.anchor,
            durationMs: 0,
            steady: true,
          },
        ]
      : []),
  ];
}

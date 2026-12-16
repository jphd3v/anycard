import { flushSync } from "react-dom";
import type { TransitionRunner } from "../presenter/ports";

// A transition interrupted by a newer one rejects `ready` with an AbortError
// while the DOM update itself still applies; that rejection is expected.
const ignoreSkippedTransition = <T>(transition: T): T => {
  (transition as { ready?: Promise<unknown> } | undefined)?.ready?.catch(
    () => {}
  );
  return transition;
};

let running = 0;

/** The one place the app starts a View Transition; the presenter and Table chrome share it. */
export const browserTransitions: TransitionRunner = {
  isAvailable: () =>
    typeof document.startViewTransition === "function" &&
    document.visibilityState === "visible",
  start: (update, type) => {
    try {
      const transition = ignoreSkippedTransition(
        document.startViewTransition(update)
      );
      if (type) transition.types?.add(type);
      running += 1;
      const done = () => {
        running -= 1;
      };
      transition.finished.then(done, done);
      return {
        finished: transition.finished,
        skip: () => transition.skipTransition(),
      };
    } catch {
      return null;
    }
  },
};

/**
 * Runs a React update inside a transition when the browser can, otherwise at
 * once. A new transition would cut short one already running, such as a card
 * in flight, so while one runs the update applies without its own.
 */
export const safeStartViewTransition = (callback: () => void): void => {
  const started =
    running === 0 &&
    browserTransitions.isAvailable() &&
    browserTransitions.start(() => flushSync(callback));
  if (!started) callback();
};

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
      return {
        finished: transition.finished,
        skip: () => transition.skipTransition(),
      };
    } catch {
      return null;
    }
  },
};

/** Runs a React update inside a transition when the browser can, otherwise at once. */
export const safeStartViewTransition = (callback: () => void): void => {
  const started =
    browserTransitions.isAvailable() &&
    browserTransitions.start(() => flushSync(callback));
  if (!started) callback();
};

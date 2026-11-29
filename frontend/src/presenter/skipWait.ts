import type { PresenterClock, TransitionHandle } from "./ports";

/**
 * Lets the table skip what is animating: a skip resolves every pending wait
 * at once, finishes the running transition, and makes later waits return
 * immediately until it is cleared.
 */
export function createSkipWait(clock: PresenterClock) {
  let requested = false;
  const waiters = new Set<() => void>();
  let activeTransition: TransitionHandle | null = null;

  const release = () => {
    for (const cancel of waiters) cancel();
    waiters.clear();
  };

  return {
    isRequested: () => requested,

    /** Skip from now on: pending waits end and the running transition finishes. */
    request() {
      requested = true;
      release();
      activeTransition?.skip?.();
    },

    /** Skip later waits without ending the ones pending now. */
    skipFromNow() {
      requested = true;
    },

    /** Stop skipping and forget the waits and transition under way. */
    clear() {
      requested = false;
      waiters.clear();
      activeTransition = null;
    },

    /** Resolves after `durationMs`, or at once when skipping. */
    wait(durationMs: number): Promise<void> {
      if (durationMs <= 0 || requested) return Promise.resolve();
      return new Promise((resolve) => {
        let handle = 0;
        const cancel = () => {
          clock.clearTimeout(handle);
          waiters.delete(cancel);
          resolve();
        };
        handle = clock.setTimeout(() => {
          waiters.delete(cancel);
          resolve();
        }, durationMs);
        waiters.add(cancel);
      });
    },

    /** Waits for `handle` to finish; a skip finishes it early. */
    async awaitTransition(handle: TransitionHandle) {
      activeTransition = handle;
      try {
        await handle.finished;
      } catch {
        // A failed transition still applied its update; continue with the next step.
      }
      activeTransition = null;
    },

    forgetTransition() {
      activeTransition = null;
    },

    /** Ends pending waits and the running transition without skipping later ones. */
    cancel() {
      release();
      activeTransition?.skip?.();
      activeTransition = null;
    },

    /** Ends pending waits, e.g. when the presenter goes away. */
    release,
  };
}

export type SkipWait = ReturnType<typeof createSkipWait>;

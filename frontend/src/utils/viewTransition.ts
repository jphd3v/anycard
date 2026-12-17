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

/** A fixed value in [0, 1) for a card and a purpose, so each card varies alike. */
const noise = (cardId: number, salt: number): number => {
  let x = Math.imul(cardId ^ Math.imul(salt, 0x27d4eb2d), 0x9e3779b1);
  x ^= x >>> 15;
  x = Math.imul(x, 0x85ebca6b);
  x ^= x >>> 13;
  return (x >>> 0) / 2 ** 32;
};

const CARD_PSEUDO = /^::view-transition-(group|image-pair)\(card-(\d+)\)$/;

/**
 * Cards gathered to the deck leave at slightly different moments, each on
 * its own tilt and arc, within the transition's duration.
 */
const scatterGather = () => {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  for (const animation of document.getAnimations()) {
    const effect = animation.effect as KeyframeEffect | null;
    const match = effect?.pseudoElement?.match(CARD_PSEUDO);
    if (!effect || !match) continue;
    const id = Number(match[2]);
    const total = Number(effect.getTiming().duration) || 0;
    const delay = noise(id, 1) * total * 0.35;
    // Held at the start until the card leaves, and gone once it lands, so
    // nothing lingers into the next transition.
    const timing = {
      delay,
      duration: total - delay,
      fill: "backwards" as const,
    };
    if (match[1] === "group") {
      effect.updateTiming(timing);
      continue;
    }
    animation.cancel();
    const tilt = (noise(id, 2) - 0.5) * 24;
    const drift = (noise(id, 3) - 0.5) * 16;
    const lift = -6 - noise(id, 4) * 10;
    document.documentElement.animate(
      [
        { rotate: "0deg", translate: "0 0", scale: 1 },
        {
          offset: 0.45,
          rotate: `${tilt}deg`,
          translate: `${drift}% ${lift}%`,
          scale: 0.96,
        },
        { rotate: "0deg", translate: "0 0", scale: 1 },
      ],
      {
        ...timing,
        easing: "ease-in-out",
        pseudoElement: effect.pseudoElement!,
      }
    );
  }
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
      if (type === "gather") transition.ready.then(scatterGather, () => {});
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

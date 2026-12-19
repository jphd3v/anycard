const DEFAULT_CARD_FLIP_MS = 320;

const CARD_MOVE_MS = 560;
const DEAL_MS = 180;

/**
 * How long the cards take to fly back to the deck for a new round: all at
 * once, each starting a little apart (utils/viewTransition.ts).
 */
export const GATHER_MS = 680;

/**
 * How long cards rest where they landed when the same move takes them away
 * again, as a trick swept to its winner or a capture to its pile, so the
 * table shows what was completed before it goes.
 */
export const SHOWN_BEFORE_TAKEN_MS = 900;

/**
 * How long a card travels. Every play takes the same time however many
 * moves wait behind it, so a burst of bot turns keeps one rhythm.
 */
export function cardTravelMs(dealing: boolean): number {
  return dealing ? DEAL_MS : CARD_MOVE_MS;
}

function parseDurationMs(value: string, fallback: number): number {
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  if (trimmed.endsWith("ms")) {
    const ms = Number.parseFloat(trimmed.slice(0, -2));
    return Number.isFinite(ms) ? ms : fallback;
  }
  if (trimmed.endsWith("s")) {
    const sec = Number.parseFloat(trimmed.slice(0, -1));
    return Number.isFinite(sec) ? sec * 1000 : fallback;
  }
  const raw = Number.parseFloat(trimmed);
  return Number.isFinite(raw) ? raw : fallback;
}

export function getCardFlipDurationMs(): number {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return DEFAULT_CARD_FLIP_MS;
  }
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
    return 0;
  }
  const cssValue = getComputedStyle(document.documentElement).getPropertyValue(
    "--card-flip-duration"
  );
  return parseDurationMs(cssValue, DEFAULT_CARD_FLIP_MS);
}

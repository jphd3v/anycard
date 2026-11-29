const DEFAULT_CARD_FLIP_MS = 320;

/** Every move takes the same time, so the player can follow it; only a long backlog is hurried. */
const CARD_MOVE_MS = 800;
const CATCH_UP_CARD_MOVE_MS = 400;
const CATCH_UP_BACKLOG = 3;

export function getDynamicDuration(queueLength: number): number {
  return queueLength >= CATCH_UP_BACKLOG ? CATCH_UP_CARD_MOVE_MS : CARD_MOVE_MS;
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

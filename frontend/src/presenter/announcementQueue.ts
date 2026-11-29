import { english, type Text } from "../../../shared/phrase";
import type { AnnounceAnchor } from "../../../shared/schemas";
import type { PresenterClock } from "./ports";

export type AnnouncementInput = {
  text: Text;
  anchor?: AnnounceAnchor;
};

export type ActiveAnnouncement = {
  id: string;
  label: Text;
  anchor?: AnnounceAnchor;
  durationMs: number;
};

type PendingAnnouncement = ActiveAnnouncement & { anchorKey: string };

const MAX_ANNOUNCEMENT_QUEUE_SIZE = 12;
const ANNOUNCEMENT_BURST_WINDOW_MS = 350;
export const ANNOUNCEMENT_CHAIN_GAP_MS = 140;
/** A shown announcement stays at least this long before a newer one for the same anchor replaces it. */
export const ANNOUNCEMENT_MIN_VISIBLE_MS = 1400;

function getAnchorKey(anchor?: AnnounceAnchor): string {
  if (anchor?.type === "pile") {
    return `pile:${anchor.pileId}`;
  }
  return "screen";
}

/** Bursts stay readable longer because they arrive faster than they can be read. */
export function getAnnouncementDurationMs(
  text: string,
  isBurst: boolean
): number {
  if (isBurst) {
    return Math.max(2800, Math.min(5600, Math.round(2800 + text.length * 16)));
  }
  return Math.max(2000, Math.min(4200, Math.round(1700 + text.length * 14)));
}

/**
 * Shows one announcement at a time. A newer announcement for the same anchor
 * replaces the pending or visible one, because announcements describe
 * transient state and only the latest is still true.
 */
export function createAnnouncementQueue(options: {
  clock: PresenterClock;
  createId: () => string;
  onChange: (active: ActiveAnnouncement | null) => void;
}) {
  const { clock, createId, onChange } = options;
  let queue: PendingAnnouncement[] = [];
  let active: PendingAnnouncement | null = null;
  let chainTimer: number | null = null;
  let swapTimer: number | null = null;
  let shownAt = 0;
  let lastQueuedAt: number | null = null;
  let burstCount = 0;

  const show = (next: PendingAnnouncement) => {
    active = next;
    shownAt = clock.now();
    onChange({
      id: next.id,
      label: next.label,
      anchor: next.anchor,
      durationMs: next.durationMs,
    });
  };

  const showNext = () => {
    if (active) return;
    const next = queue.shift();
    if (next) show(next);
  };

  const clearChainTimer = () => {
    if (chainTimer !== null) {
      clock.clearTimeout(chainTimer);
      chainTimer = null;
    }
  };

  const clearSwapTimer = () => {
    if (swapTimer !== null) {
      clock.clearTimeout(swapTimer);
      swapTimer = null;
    }
  };

  const swapSameAnchor = () => {
    if (!active) return;
    const key = active.anchorKey;
    const index = queue.findIndex((item) => item.anchorKey === key);
    if (index < 0) return;
    const [next] = queue.splice(index, 1);
    show(next);
  };

  return {
    push(input: AnnouncementInput) {
      const now = clock.now();
      burstCount =
        lastQueuedAt !== null &&
        now - lastQueuedAt <= ANNOUNCEMENT_BURST_WINDOW_MS
          ? burstCount + 1
          : 1;
      lastQueuedAt = now;

      const label =
        typeof input.text === "string"
          ? input.text.replace(/\s+/g, " ").trim()
          : input.text;
      if (!english(label)) return;

      const pending: PendingAnnouncement = {
        id: createId(),
        label,
        anchor: input.anchor,
        anchorKey: getAnchorKey(input.anchor),
        durationMs: getAnnouncementDurationMs(english(label), burstCount >= 2),
      };

      queue = queue.filter((item) => item.anchorKey !== pending.anchorKey);
      if (active?.anchorKey === pending.anchorKey) {
        const remainingMs = ANNOUNCEMENT_MIN_VISIBLE_MS - (now - shownAt);
        if (remainingMs <= 0) {
          show(pending);
          return;
        }
        // Replacing at once would flash the shown one past the reader.
        queue.push(pending);
        clearSwapTimer();
        swapTimer = clock.setTimeout(() => {
          swapTimer = null;
          swapSameAnchor();
        }, remainingMs);
        return;
      }

      if (queue.length >= MAX_ANNOUNCEMENT_QUEUE_SIZE) {
        queue.shift();
      }
      queue.push(pending);
      clock.requestFrame(showNext);
    },

    complete(id: string) {
      if (active?.id !== id) return;
      active = null;
      onChange(null);
      clearChainTimer();
      clearSwapTimer();
      chainTimer = clock.setTimeout(() => {
        chainTimer = null;
        showNext();
      }, ANNOUNCEMENT_CHAIN_GAP_MS);
    },

    clear() {
      clearChainTimer();
      clearSwapTimer();
      queue = [];
      active = null;
      lastQueuedAt = null;
      burstCount = 0;
      onChange(null);
    },
  };
}

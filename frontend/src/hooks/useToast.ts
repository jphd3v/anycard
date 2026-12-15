import { useCallback, useRef, useEffect } from "react";
import { useSetAtom } from "jotai";
import {
  statusMessageAtom,
  type StatusMessage,
  type StatusTone,
  type StatusSource,
} from "../state";
import type { Text } from "../../../shared/phrase";
import { sfx } from "../utils/audio";
import { sameText } from "../i18n/gameText";

const DEFAULT_TOAST_DURATION_MS = 3750;
/** Errors stay a little longer, so they are read before they go. */
const ERROR_TOAST_DURATION_MS = 6500;
/** How long a closing message fades before it goes (the CSS animation). */
const TOAST_FADE_MS = 600;

/**
 * Shared toast hook that manages status messages with automatic cleanup.
 * This consolidates the toast logic previously duplicated across components.
 */
export function useToast() {
  const addStatusMessage = useSetAtom(statusMessageAtom);
  const activeTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

  // Cleanup all timers on unmount
  useEffect(() => {
    const timers = activeTimersRef.current;
    return () => {
      for (const timer of timers) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  // A closing message fades out before it is removed. The removal is not
  // tied to this component, which may unmount (leave the table) meanwhile.
  const fadeOut = useCallback(
    (id: number) => {
      addStatusMessage((prev) =>
        prev.map((m) => (m.id === id ? { ...m, leaving: true } : m))
      );
      setTimeout(
        () => addStatusMessage((prev) => prev.filter((m) => m.id !== id)),
        TOAST_FADE_MS
      );
    },
    [addStatusMessage]
  );

  const showToast = useCallback(
    (
      message: Text,
      tone: StatusTone = "success",
      source: StatusSource = "app",
      durationMs: number = DEFAULT_TOAST_DURATION_MS
    ) => {
      if (tone === "error") sfx.play("invalid");
      const id = Date.now() + Math.random();
      const newMessage: StatusMessage = { id, message, tone, source };

      // Newest first. The same message again replaces the newest rather than
      // stacking a copy, so repeating a refused move shows it once.
      addStatusMessage((prev) =>
        sameText(prev[0]?.message, message) && prev[0].tone === tone
          ? [newMessage, ...prev.slice(1)]
          : [newMessage, ...prev]
      );

      const timer = setTimeout(
        () => {
          fadeOut(id);
          activeTimersRef.current.delete(timer);
        },
        tone === "error"
          ? Math.max(durationMs, ERROR_TOAST_DURATION_MS)
          : durationMs
      );
      activeTimersRef.current.add(timer);

      return id;
    },
    [addStatusMessage, fadeOut]
  );

  return { showToast, removeToast: fadeOut };
}

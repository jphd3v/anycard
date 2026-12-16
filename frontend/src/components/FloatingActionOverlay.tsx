import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { FloatingPoint } from "../table/calloutPlacement";
import type { Text } from "../../../shared/phrase";
import { say } from "../i18n/gameText";
import { SuitText } from "./SuitText";

export interface FloatingActionItem extends FloatingPoint {
  id: string;
  label: Text;
  durationMs?: number;
  /** Stays in place, without fading, until it is taken away. */
  steady?: boolean;
}

interface Props {
  actions: FloatingActionItem[];
  onComplete: (id: string) => void;
  /** Duration in ms for the float/fade animation + auto-dismiss. Defaults to existing behavior. */
  durationMs?: number;
  viewTransitionName?: string;
}

const HORIZONTAL_SAFE_PADDING_PX = 12;
const VERTICAL_SAFE_PADDING_PX = 12;
const FLOAT_UP_TRAVEL_PX = 50;
const SIDE_GAP_PX = 8;
/** How far `float-up-fade` lifts a bubble; one below its anchor starts lower by that. */
const FLOAT_RISE_PX = 30;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function FloatingActionOverlay({
  actions,
  onComplete,
  durationMs,
  viewTransitionName,
}: Props) {
  if (!actions.length) return null;
  const resolvedDurationMs = durationMs ?? 1600;

  return (
    <div
      className="fixed inset-0 pointer-events-none z-[var(--layer-table-floating)] overflow-hidden"
      style={viewTransitionName ? { viewTransitionName } : undefined}
    >
      {actions.map((action) => (
        <FloatingAction
          key={action.id}
          action={action}
          onComplete={() => onComplete(action.id)}
          durationMs={action.durationMs ?? resolvedDurationMs}
          setAnimationDuration={
            action.durationMs !== undefined || durationMs !== undefined
          }
        />
      ))}
    </div>
  );
}

function FloatingAction({
  action,
  onComplete,
  durationMs,
  setAnimationDuration,
}: {
  action: FloatingActionItem;
  onComplete: () => void;
  durationMs: number;
  setAnimationDuration: boolean;
}) {
  const bubbleRef = useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = useState({ left: action.x, top: action.y });

  useEffect(() => {
    if (action.steady) return;
    const timer = window.setTimeout(onComplete, durationMs); // Slightly longer than animation
    return () => clearTimeout(timer);
  }, [action.steady, durationMs, onComplete]);

  useLayoutEffect(() => {
    const recalculatePosition = () => {
      const bubbleEl = bubbleRef.current;
      const bubbleWidth = bubbleEl?.offsetWidth ?? 0;
      const bubbleHeight = bubbleEl?.offsetHeight ?? 0;
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;

      const halfBubbleWidth = bubbleWidth / 2;
      const anchorX =
        action.side === "left"
          ? action.x - SIDE_GAP_PX - halfBubbleWidth
          : action.side === "right"
            ? action.x + SIDE_GAP_PX + halfBubbleWidth
            : action.x;
      const anchorY =
        action.side === "left" || action.side === "right"
          ? action.y - bubbleHeight / 2
          : action.side === "above"
            ? action.y - SIDE_GAP_PX - bubbleHeight
            : action.side === "below"
              ? action.y + SIDE_GAP_PX + (action.steady ? 0 : FLOAT_RISE_PX)
              : action.y;
      const minLeft = halfBubbleWidth + HORIZONTAL_SAFE_PADDING_PX;
      const maxLeft = Math.max(
        minLeft,
        viewportWidth - halfBubbleWidth - HORIZONTAL_SAFE_PADDING_PX
      );
      const left = clamp(anchorX, minLeft, maxLeft);

      // The animation moves the bubble up by FLOAT_UP_TRAVEL_PX from its
      // anchor; a steady one stays put.
      const minTop =
        VERTICAL_SAFE_PADDING_PX + (action.steady ? 0 : FLOAT_UP_TRAVEL_PX);
      const maxTop = Math.max(
        minTop,
        viewportHeight - bubbleHeight - VERTICAL_SAFE_PADDING_PX
      );
      const top = clamp(anchorY, minTop, maxTop);

      setPosition((prev) => {
        if (prev.left === left && prev.top === top) {
          return prev;
        }
        return { left, top };
      });
    };

    recalculatePosition();
    window.addEventListener("resize", recalculatePosition);
    window.addEventListener("orientationchange", recalculatePosition);
    return () => {
      window.removeEventListener("resize", recalculatePosition);
      window.removeEventListener("orientationchange", recalculatePosition);
    };
  }, [action.x, action.y, action.side, action.label, action.steady]);

  return (
    <div
      className={`absolute w-max flex flex-col items-center ${action.steady ? "count-step" : "animate-float-up-fade"}`}
      data-testid={action.steady ? "count-step" : undefined}
      style={{
        left: position.left,
        top: position.top,
        animationDuration:
          setAnimationDuration && !action.steady
            ? `${durationMs}ms`
            : undefined,
      }}
    >
      <div
        ref={bubbleRef}
        className="max-w-[min(88vw,30rem)] table-callout px-3.5 py-2 sm:px-4 rounded-2xl leading-snug text-center whitespace-normal break-words"
      >
        <SuitText text={say(action.label)} />
      </div>
      {/* Optional: a small tail or pointer could go here */}
    </div>
  );
}

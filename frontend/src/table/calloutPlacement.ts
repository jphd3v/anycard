/**
 * Where a bubble goes. Without a side, (x, y) is its top centre. With one, the
 * bubble sits on that side of the point, clear of it: "left" and "right" centre
 * it vertically on y, "above" and "below" horizontally on x.
 */
export type FloatingPoint = {
  x: number;
  y: number;
  side?: "left" | "right" | "above" | "below";
};

type Box = { left: number; top: number; width: number; height: number };

/**
 * Where a seat's move is called out, next to its seat pod and off its cards:
 * a pod that asks for a side gets it; otherwise the callout goes beside the
 * pod, on the side facing the middle of the table, since a seat's cards lie
 * below or beside its pod's other edges. A pod in the middle third takes the
 * left.
 */
export function calloutBeside(
  pod: Box,
  table: Box,
  asked?: "above" | "below"
): FloatingPoint {
  const midX = pod.left + pod.width / 2;
  if (asked === "above") return { x: midX, y: pod.top, side: "above" };
  if (asked === "below")
    return { x: midX, y: pod.top + pod.height, side: "below" };
  const midY = pod.top + pod.height / 2;
  const onLeftThird = midX < table.left + table.width / 3;
  return onLeftThird
    ? { x: pod.left + pod.width, y: midY, side: "right" }
    : { x: pod.left, y: midY, side: "left" };
}

/** The callout for a seat's move by its pod on the table, if one is shown. */
export function calloutBySeatPod(
  table: HTMLElement | null,
  seatId: string
): FloatingPoint | null {
  if (!table) return null;
  const pods = table.querySelectorAll<HTMLElement>(
    `[data-testid="seat-pod"][data-seat-id="${CSS.escape(seatId)}"]`
  );
  for (const pod of pods) {
    const rect = pod.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;
    const asked = pod.dataset.calloutSide;
    return calloutBeside(
      rect,
      table.getBoundingClientRect(),
      asked === "above" || asked === "below" ? asked : undefined
    );
  }
  return null;
}

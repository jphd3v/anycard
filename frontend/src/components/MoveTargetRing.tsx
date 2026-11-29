import { useAtomValue } from "jotai";
import { highlightTargetsAtom } from "../state";

export function MoveTargetRing({
  over = false,
  className,
}: {
  over?: boolean;
  className: string;
}) {
  const enabled = useAtomValue(highlightTargetsAtom);
  if (!enabled) return null;
  return (
    <div
      aria-hidden="true"
      className={`move-target-ring ${className}`}
      data-over={over || undefined}
    />
  );
}

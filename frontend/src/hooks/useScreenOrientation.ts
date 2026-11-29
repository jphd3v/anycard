import { useEffect } from "react";
import { useAtomValue } from "jotai";
import { platform } from "../platform";
import { screenOrientationAtom } from "../state";

/**
 * Holds the app to the screen orientation chosen in Settings; "auto" leaves
 * it to the device. A browser keeps its own, so this acts only in the app.
 */
export function useScreenOrientation() {
  const choice = useAtomValue(screenOrientationAtom);
  useEffect(() => {
    platform
      .holdOrientation(choice)
      .catch((error: unknown) =>
        console.warn("[orientation] Could not apply", choice, error)
      );
  }, [choice]);
}

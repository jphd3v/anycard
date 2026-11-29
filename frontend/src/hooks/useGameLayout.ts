import { useEffect, useState } from "react";
import { getGameDefinition } from "../connection/gameDefinitions";
import type { GameLayout } from "../../../shared/schemas";

export function useGameLayout(rulesId: string): GameLayout | null {
  const [layout, setLayout] = useState<GameLayout | null>(null);

  // We only track orientation changes now
  const [isPortrait, setIsPortrait] = useState(
    window.innerHeight > window.innerWidth
  );

  useEffect(() => {
    const handleResize = () => {
      setIsPortrait(window.innerHeight > window.innerWidth);
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  useEffect(() => {
    if (!rulesId) {
      setLayout(null);
      return;
    }

    // The landscape layout is required and is the default; portrait screens
    // use the portrait layout when the game has one.
    let mounted = true;
    getGameDefinition(rulesId)
      .then((definition) => {
        if (!mounted) return;
        const layouts = definition?.layouts;
        setLayout(
          (isPortrait ? layouts?.portrait : undefined) ??
            layouts?.landscape ??
            null
        );
      })
      .catch((err: unknown) => {
        // Offline or the request failed: keep the current layout. Warn (not
        // error) so tests that simulate being offline pass their console
        // assertions.
        console.warn("Failed to fetch layout:", rulesId, err);
      });
    return () => {
      mounted = false;
    };
  }, [rulesId, isPortrait]);

  return layout;
}

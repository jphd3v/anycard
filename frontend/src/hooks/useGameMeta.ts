import { useEffect, useState } from "react";
import { getGameDefinition } from "../connection/gameDefinitions";
import type { GameMeta } from "../../../shared/schemas";

export function useGameMeta(
  rulesId: string | null | undefined
): GameMeta | null {
  const [meta, setMeta] = useState<GameMeta | null>(null);

  useEffect(() => {
    if (!rulesId) {
      setMeta(null);
      return;
    }

    let mounted = true;
    getGameDefinition(rulesId)
      .then((definition) => {
        if (mounted) setMeta(definition?.meta ?? null);
      })
      .catch(() => {
        if (mounted) setMeta(null);
      });
    return () => {
      mounted = false;
    };
  }, [rulesId]);

  return meta;
}

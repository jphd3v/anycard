import { useAtomValue } from "jotai";
import { availableGamesAtom } from "../state";
import { gameWords } from "../i18n/gameText";

export function useGameTitle(rulesId: string | undefined | null) {
  const availableGames = useAtomValue(availableGamesAtom);

  if (!rulesId) return null;

  const game = availableGames.find((g) => g.id === rulesId);
  return gameWords(rulesId, game?.name ?? rulesId);
}

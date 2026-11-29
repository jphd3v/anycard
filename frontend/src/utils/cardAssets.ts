import type { CardView } from "../../../shared/schemas";
import {
  DEFAULT_CARD_BACK,
  DEFAULT_CARD_SET,
  findCardSetById,
} from "../cardSets";
import { normalizeRank, normalizeSuit } from "./cardCodes";

const buildCardAssetPath = (
  card: CardView,
  cardSet: string,
  cardSetPath?: string,
  options?: { forceFaceDown?: boolean }
) => {
  const assetBase = cardSetPath
    ? `/cards/${cardSetPath}/`
    : `/cards/${cardSet}/`;

  const faceDown = options?.forceFaceDown ?? card.faceDown;

  if (faceDown) {
    return `${assetBase}${DEFAULT_CARD_BACK}.svg`;
  }

  const rankCode = normalizeRank(card.rank);

  if (!rankCode) {
    return undefined;
  }

  if (rankCode === "JOKER") {
    const suitCode = normalizeSuit(card.suit);
    const filename = suitCode === "black" ? "2J" : "1J";
    return `${assetBase}${filename}.svg`;
  }

  const suitCode = normalizeSuit(card.suit);
  if (!suitCode || suitCode === "red" || suitCode === "black") {
    return undefined;
  }

  return `${assetBase}${rankCode}${suitCode}.svg`;
};

export const getCardAssetPaths = (
  card: CardView,
  selectedCardSet: string
): { front: string; back: string; frontCandidate?: string } => {
  const selectedSet = findCardSetById(selectedCardSet);
  const fallbackSet = findCardSetById(DEFAULT_CARD_SET);

  const primaryFront = buildCardAssetPath(
    card,
    selectedSet?.id ?? selectedCardSet,
    selectedSet?.path,
    { forceFaceDown: false }
  );

  const primaryBack = buildCardAssetPath(
    card,
    selectedSet?.id ?? selectedCardSet,
    selectedSet?.path,
    { forceFaceDown: true }
  );

  let frontCandidate = primaryFront;

  if (!frontCandidate && selectedSet?.id !== fallbackSet?.id && fallbackSet) {
    frontCandidate = buildCardAssetPath(
      card,
      fallbackSet.id,
      fallbackSet.path,
      { forceFaceDown: false }
    );
  }

  const backSet =
    selectedSet ?? fallbackSet ?? findCardSetById(DEFAULT_CARD_SET);
  const backSetPath = backSet?.path ?? backSet?.id ?? DEFAULT_CARD_SET;
  const back = primaryBack ?? `/cards/${backSetPath}/${DEFAULT_CARD_BACK}.svg`;

  return {
    front: frontCandidate ?? back,
    back,
    frontCandidate: frontCandidate ?? undefined,
  };
};

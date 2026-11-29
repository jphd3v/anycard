import type { CardView } from "../../../shared/schemas";
import { t } from "../i18n";

/** What a screen reader or a UI test calls a card; a hidden card has no name of its own. */
export function cardName(card: Pick<CardView, "faceDown" | "label">): string {
  return card.faceDown ? t("Face-down card") : (card.label ?? t("Card"));
}

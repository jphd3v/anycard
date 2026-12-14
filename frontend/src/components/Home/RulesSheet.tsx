import { useEffect, useState } from "react";
import { getGameDefinition } from "../../connection/gameDefinitions";
import { MarkdownRenderer } from "../MarkdownRenderer";
import { Sheet } from "./Sheet";
import { language, t } from "../../i18n";

/** A game's rules, over its sheet; closing them returns to the sheet. */
export function RulesSheet({
  rulesId,
  gameName,
  onClose,
}: {
  rulesId: string;
  gameName: string;
  onClose: () => void;
}) {
  const [rules, setRules] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    getGameDefinition(rulesId)
      .then((definition) => {
        if (!cancelled) {
          setRules(
            (language() === "en"
              ? undefined
              : definition?.translatedRules?.[language()]) ??
              definition?.rulesMarkdown ??
              t("Rules aren't available.")
          );
        }
      })
      .catch(() => {
        if (!cancelled) setRules(t("Rules aren't available."));
      });
    return () => {
      cancelled = true;
    };
  }, [rulesId]);

  return (
    <Sheet
      title={gameName}
      subtitle={t("How to play")}
      onClose={onClose}
      testId="rules-sheet"
      className="rules-sheet"
    >
      {rules === null ? (
        <div
          role="status"
          aria-busy="true"
          className="flex justify-center py-6"
        >
          <div className="spinner h-6 w-6 border-2" />
        </div>
      ) : (
        <MarkdownRenderer content={rules} />
      )}
    </Sheet>
  );
}

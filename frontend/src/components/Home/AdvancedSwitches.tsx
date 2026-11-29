import { useAtom } from "jotai";
import { highlightTargetsAtom, skipDealsAtom } from "../../state";
import { SwitchRow } from "./menuControls";
import { t } from "../../i18n";

/**
 * The advanced options that hold for every game, the same in Settings and
 * in a table's menu.
 */
export function AdvancedSwitches() {
  const [highlightTargets, setHighlightTargets] = useAtom(highlightTargetsAtom);
  const [skipDeals, setSkipDeals] = useAtom(skipDealsAtom);
  return (
    <>
      <SwitchRow
        label={t("Highlight targets")}
        sub={t("Ring the piles a chosen card may go to")}
        checked={highlightTargets}
        onChange={() => setHighlightTargets((on) => !on)}
      />
      <SwitchRow
        label={t("Skip dealing")}
        sub={t("Show dealt cards at once, without the deal")}
        checked={skipDeals}
        onChange={() => setSkipDeals((on) => !on)}
      />
    </>
  );
}

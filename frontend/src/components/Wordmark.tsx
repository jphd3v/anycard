import { useAtomValue } from "jotai";
import { cardSetAtom } from "../state";
import { getCardAssetPaths } from "../utils/cardAssets";

/**
 * "AnyCard" in gold foil, the colour of the table's gold. `sheen` passes a
 * light over it now and then, in step with the aces' sheen.
 */
export function Wordmark({ sheen = false }: { sheen?: boolean }) {
  return (
    <span className={`wordmark${sheen ? " wordmark-sheen" : ""}`}>AnyCard</span>
  );
}

/** A thin gold rule with the four suits in its middle, under the name. */
export function SuitRule({ className = "" }: { className?: string }) {
  return (
    <span className={`suit-rule ${className}`} aria-hidden>
      <span className="suit-rule-line" />
      <span className="suit-rule-suits">
        <span>♠</span>
        <span className="is-red">♥</span>
        <span className="is-red">♦</span>
        <span>♣</span>
      </span>
      <span className="suit-rule-line" />
    </span>
  );
}

export function LogoMark() {
  const deck = useAtomValue(cardSetAtom);
  return (
    <span className="logo-mark" aria-hidden>
      {["C", "H", "S"].map((suit) => (
        <img
          key={suit}
          src={
            getCardAssetPaths({ id: 0, rank: "A", suit, faceDown: false }, deck)
              .front
          }
          alt=""
        />
      ))}
    </span>
  );
}

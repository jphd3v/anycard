import type { CSSProperties } from "react";
import { useAtomValue } from "jotai";
import { cardSetAtom } from "../state";
import { getCardAssetPaths } from "../utils/cardAssets";

const FAN_DECK = "/cards/digitaldesignlabs/xl";
/** Ten of diamonds, jack of clubs, queen of hearts and ace of spades. */
const FAN_CARDS = ["TD", "JC", "QH", "AS"];
const ANGLES = [-21, -7, 7, 21];

/**
 * The fan's cards from the main deck, dealt face down onto a stack and turned
 * over into a fan, with a gold sheen that passes over them now and then. The
 * welcome and About open on it. With reduced motion the fan is simply there.
 */
export function AceFan({ className = "" }: { className?: string }) {
  return (
    <div className={`ace-fan ${className}`} aria-hidden>
      <div className="ace-fan-float">
        {FAN_CARDS.map((card, i) => (
          <div
            key={card}
            className="ace-fan-card"
            style={{ "--i": i, "--angle": `${ANGLES[i]}deg` } as CSSProperties}
          >
            <div className="ace-fan-turn">
              <div className="ace-fan-face">
                <img src={`${FAN_DECK}/${card}.svg`} alt="" />
                <span className="ace-fan-sheen" />
              </div>
              <div className="ace-fan-back">
                <img src={`${FAN_DECK}/1B.svg`} alt="" />
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** The welcome's fan in small, beside the name on Home, in the chosen deck. */
export function LogoMark() {
  const deck = useAtomValue(cardSetAtom);
  return (
    <span className="logo-mark" aria-hidden>
      {FAN_CARDS.map((card, i) => (
        <img
          key={card}
          src={
            getCardAssetPaths(
              { id: 0, rank: card[0], suit: card[1], faceDown: false },
              deck
            ).front
          }
          style={{ "--i": i } as CSSProperties}
          alt=""
        />
      ))}
    </span>
  );
}

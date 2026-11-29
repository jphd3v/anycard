import type { CSSProperties } from "react";

const DECK = "/cards/digitaldesignlabs/xl";
const ACES = ["AC", "AD", "AH", "AS"];
const ANGLES = [-21, -7, 7, 21];

/**
 * The four aces of the main deck, dealt face down onto a stack and turned
 * over into a fan, with a gold sheen that passes over them now and then.
 * The welcome and About open on it. With reduced motion the fan is simply
 * there.
 */
export function AceFan({ className = "" }: { className?: string }) {
  return (
    <div className={`ace-fan ${className}`} aria-hidden>
      <div className="ace-fan-float">
        {ACES.map((card, i) => (
          <div
            key={card}
            className="ace-fan-card"
            style={{ "--i": i, "--angle": `${ANGLES[i]}deg` } as CSSProperties}
          >
            <div className="ace-fan-turn">
              <div className="ace-fan-face">
                <img src={`${DECK}/${card}.svg`} alt="" />
                <span className="ace-fan-sheen" />
              </div>
              <div className="ace-fan-back">
                <img src={`${DECK}/1B.svg`} alt="" />
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

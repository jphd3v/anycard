import {
  forwardRef,
  HTMLAttributes,
  CSSProperties,
  useEffect,
  useRef,
  useState,
} from "react";
import { useAtomValue } from "jotai";
import type { CardView, PileLayout } from "../../../shared/schemas";
import { cardSetAtom } from "../state";
import { getCardAssetPaths } from "../utils/cardAssets";
import { cardName } from "../utils/cardName";
import { sfx } from "../utils/audio";
import { t } from "../i18n";
import { useCardChoice } from "../table/moveGesture";
import { useCardMotion, usePresentedView } from "../presenter/presented";

const frontCacheByGame = new Map<string, Map<number, string>>();

const getFrontCache = (gameId?: string | null) => {
  if (!gameId) return null;
  const existing = frontCacheByGame.get(gameId);
  if (existing) return existing;
  const next = new Map<number, string>();
  frontCacheByGame.set(gameId, next);
  return next;
};

interface CardProps extends HTMLAttributes<HTMLDivElement> {
  card: CardView;
  index?: number;
  pileLayout?: PileLayout;
  pileId?: string;
  isMoveTarget?: boolean;
  dimImmovable?: boolean;
}

export const Card = forwardRef<HTMLDivElement, CardProps>(
  (
    {
      card,
      className = "",
      index = 0,
      pileLayout = "complete",
      pileId,
      isMoveTarget,
      dimImmovable = false,
      style,
      ...rest
    },
    ref
  ) => {
    const selectedCardSet = useAtomValue(cardSetAtom);
    const view = usePresentedView();
    const frontCache = getFrontCache(view?.gameId);
    const { front, back, frontCandidate } = getCardAssetPaths(
      card,
      selectedCardSet
    );
    const cachedFront = frontCache?.get(card.id);
    const frontAsset = frontCandidate ?? cachedFront ?? front;
    const choice = useCardChoice();
    const isClickMoveActive = choice.tapMode;
    const selectedCard = choice.chosen;
    const [isPressed, setIsPressed] = useState(false);
    const flip = useRef<HTMLDivElement>(null);
    const [turning, setTurning] = useState(false);

    // Only a real flip needs the two flexible ends. A card mounted face
    // down, or shown with reduced motion, never starts a transition.
    useEffect(() => {
      const el = flip.current!;
      const onTurn = (event: TransitionEvent) => {
        if (event.target === el && event.propertyName === "transform") {
          setTurning(event.type === "transitionrun");
        }
      };
      el.addEventListener("transitionrun", onTurn);
      el.addEventListener("transitionend", onTurn);
      el.addEventListener("transitioncancel", onTurn);
      return () => {
        el.removeEventListener("transitionrun", onTurn);
        el.removeEventListener("transitionend", onTurn);
        el.removeEventListener("transitioncancel", onTurn);
      };
    }, []);

    const legalIntents = view?.legalIntents ?? [];
    const hasAnyLegalCardMove = legalIntents.some(
      (intent) => intent.type === "move"
    );
    const isMovable = legalIntents.some(
      (intent) =>
        intent.type === "move" &&
        intent.fromPileId === pileId &&
        (intent.cardId === card.id || intent.cardIds?.includes(card.id))
    );

    const isClickable = isClickMoveActive && (isMovable || isMoveTarget);

    void pileLayout;
    const { animates: shouldAnimate, travels: isTravelling } = useCardMotion(
      card.id
    );

    const isSelected = isClickMoveActive && selectedCard?.cardId === card.id;

    // A card that may move has a steady gold glow: a moving effect, looping
    // for the whole turn, read as flashing and blurred the card under it.
    const shouldAttentionGlow = isMovable && !isMoveTarget;
    const shouldDimImmovable =
      dimImmovable && hasAnyLegalCardMove && !isMovable && !isMoveTarget;

    const restingZIndex =
      typeof style?.zIndex === "number" ? style.zIndex : index + 1;
    const activeZIndex = isSelected ? 1000 : isPressed ? 900 : restingZIndex;

    const mergedStyle: CSSProperties & {
      viewTransitionName?: string;
      viewTransitionClass?: string;
    } = {
      width: "var(--card-width)",
      height: "var(--card-height)",
      ...style,
      viewTransitionName: shouldAnimate ? `card-${card.id}` : "none",
      // A travelling card flies above the cards that only make room for it.
      viewTransitionClass: shouldAnimate
        ? isTravelling
          ? "travelling"
          : "reflow"
        : undefined,
      // Disable long-press context menus and scrolling/zooming on cards to ensure
      // reliable interaction in both drag and click modes.
      touchAction: "none",
      WebkitTouchCallout: "none",
      ...(isPressed && !isSelected
        ? {
            transform: `${style?.transform ?? ""} scale(0.96)`,
            transition: "transform 0.1s ease-out",
          }
        : {}),
      zIndex: activeZIndex,
    };

    const handleCardClick = (e: React.MouseEvent) => {
      if (!isClickable) return;
      if (!pileId) return;

      // If we are clicking a card in a pile that is a valid move target,
      // and we have a DIFFERENT card selected, we assume the user wants to complete the move.
      // We let the event bubble to the Pile handler which will execute the move.
      if (isMoveTarget && selectedCard && selectedCard.cardId !== card.id) {
        return;
      }

      e.stopPropagation();

      if (
        selectedCard &&
        selectedCard.cardId === card.id &&
        selectedCard.fromPileId === pileId
      ) {
        sfx.playCardLower();
        choice.clear();
        return;
      }

      sfx.playCardRaise();
      choice.choose(pileId, card.id);
    };

    const cursorClass = isClickable
      ? "cursor-pointer"
      : isMovable
        ? "cursor-grab"
        : "cursor-not-allowed";
    const finalClassName = `
                  relative select-none card-scene
                  focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary
                  ${className}
                  ${cursorClass}
                `;

    const face = (src: string, alt: string) => (
      <>
        <img src={src} alt={alt} aria-hidden="true" draggable={false} />
        {turning && (
          <>
            <span className="card-tip" aria-hidden="true">
              <img src={src} alt="" draggable={false} />
            </span>
            <span className="card-foot" aria-hidden="true">
              <img src={src} alt="" draggable={false} />
            </span>
          </>
        )}
      </>
    );

    useEffect(() => {
      if (!card.faceDown && frontCandidate && frontCache) {
        frontCache.set(card.id, frontCandidate);
      }
    }, [card.faceDown, card.id, frontCandidate, frontCache]);

    return (
      <div
        ref={ref}
        className={finalClassName}
        style={mergedStyle}
        draggable={false}
        data-testid={card.faceDown ? `card:back:${card.id}` : `card:${card.id}`}
        data-selected={isSelected ? "true" : undefined}
        role="img"
        aria-label={cardName(card)}
        onClick={isClickable ? handleCardClick : undefined}
        tabIndex={isClickable ? 0 : -1}
        onMouseLeave={() => setIsPressed(false)}
        onPointerDown={() => {
          if (!isClickMoveActive && isMovable) {
            sfx.playCardRaise();
            setIsPressed(true);
          }
        }}
        onPointerUp={() => setIsPressed(false)}
        onPointerCancel={() => setIsPressed(false)}
        onContextMenu={(e) => e.preventDefault()}
        {...rest}
      >
        <div
          className={`card-paper w-full h-full ${
            shouldDimImmovable ? "card-immovable-dim" : ""
          } ${shouldAttentionGlow ? "card-attention-glow" : ""}`}
          style={
            card.rotationDeg ? { rotate: `${card.rotationDeg}deg` } : undefined
          }
        >
          <div
            ref={flip}
            className={`card-flip ${
              card.faceDown ? "is-face-down" : "is-face-up"
            }`}
          >
            <div className="card-face card-face-front">
              {face(frontAsset, card.label ?? t("Card"))}
            </div>
            <div className="card-face card-face-back">
              {face(back, t("Face-down card"))}
            </div>
          </div>
        </div>
      </div>
    );
  }
);

Card.displayName = "Card";

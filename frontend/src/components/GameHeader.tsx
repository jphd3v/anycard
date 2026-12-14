import { useLayoutEffect, useRef } from "react";
import { usePresentedView } from "../presenter/presented";
import type { CardView } from "../../../shared/schemas";
import { Card } from "./Card";
import { t } from "../i18n";

interface GameHeaderProps {
  onMenuClick: () => void;
  isMenuOpen: boolean;
  className?: string;
  isOverlayActive?: boolean;
  transitionCards?: CardView[];
}

export function GameHeader({
  onMenuClick,
  isMenuOpen,
  className,
  isOverlayActive = false,
  transitionCards = [],
}: GameHeaderProps) {
  return (
    <header className={`game-header ${className ?? "z-50"}`}>
      <button
        id="tutorial-menu-btn"
        onClick={onMenuClick}
        disabled={isOverlayActive}
        className={`button-base button-icon transition-all duration-300 h-9 w-9 sm:h-11 sm:w-11 shrink-0 ${
          isMenuOpen ? "button-primary" : "button-secondary"
        } ${isOverlayActive ? "opacity-30 cursor-not-allowed" : ""}`}
        aria-label={t("Menu")}
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          fill="none"
          viewBox="0 0 24 24"
          strokeWidth={2}
          stroke="currentColor"
          className="w-5 h-5 sm:w-6 sm:h-6"
        >
          {/* Stays a menu icon: the open menu has its own close button. */}
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25h16.5"
          />
        </svg>
      </button>

      {transitionCards.length > 0 && (
        <TransitionCards cards={transitionCards} />
      )}
    </header>
  );
}

/** A pile off the grid usually deals from the header. Won cards land at the seat that took them. */
function TransitionCards({ cards }: { cards: CardView[] }) {
  const view = usePresentedView();
  const anchors = useRef<HTMLDivElement>(null);
  const won = view?.piles.find(
    (pile) =>
      pile.role === "won" && pile.cards.some((card) => card.id === cards[0].id)
  );
  const seat =
    won?.ownerId ?? won?.team?.find((id) => id === view?.currentPlayer);
  useLayoutEffect(() => {
    const node = anchors.current;
    if (!node || !seat) return;
    const pod = node
      .closest(".game-layout")
      ?.querySelector(`.seat-pod[data-seat-id="${CSS.escape(seat)}"]`)
      ?.getBoundingClientRect();
    if (!pod?.width || !pod.height) return;
    node.style.left = `${pod.left + pod.width / 2}px`;
    node.style.top = `${pod.top + pod.height / 2}px`;
    node.classList.add("at-seat");
    return () => {
      node.classList.remove("at-seat");
      node.style.left = "";
      node.style.top = "";
    };
  }, [seat, cards]);
  return (
    <div ref={anchors} className="header-card-anchors" aria-hidden="true">
      {cards.map((card) => (
        <div key={card.id} className="header-card-anchor">
          <Card card={card} className="pointer-events-none" />
        </div>
      ))}
    </div>
  );
}

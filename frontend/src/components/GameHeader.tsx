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
        <div className="header-card-anchors" aria-hidden="true">
          {transitionCards.map((card) => (
            <div key={card.id} className="header-card-anchor">
              <Card card={card} className="pointer-events-none" />
            </div>
          ))}
        </div>
      )}
    </header>
  );
}

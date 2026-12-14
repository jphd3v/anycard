import { useId, type ReactNode } from "react";
import { Overlay } from "../Overlay";
import { useReturnFocus } from "../useReturnFocus";
import { t } from "../../i18n";

/**
 * A layer over the screen that opened it: from the bottom on a phone held
 * upright, from the side in landscape, a dialog on larger
 * screens; `centered`, a card in the middle of every screen over a blurred
 * view of what is behind it; `compact`, a narrower card that keeps its
 * rounded corners on a phone, for a message or a question. The title and
 * close button stay put while the content scrolls.
 * Escape, the close button and a tap outside all call `onClose`. Without
 * `closeButton` the sheet's own buttons are the only visible way out.
 * Closing gives focus back to the control that opened it.
 */
export function Sheet({
  title,
  subtitle,
  onClose,
  testId,
  className = "",
  centered = false,
  compact = false,
  closeButton = true,
  children,
}: {
  title: string;
  subtitle?: ReactNode;
  onClose: () => void;
  testId?: string;
  className?: string;
  centered?: boolean;
  compact?: boolean;
  closeButton?: boolean;
  children: ReactNode;
}) {
  const titleId = useId();
  useReturnFocus();
  return (
    <Overlay
      translucent
      className={`menu-sheet-layer${centered ? " is-glass" : ""}`}
      aria-labelledby={titleId}
      onClick={onClose}
      data-testid={testId}
    >
      <div
        className={`menu-sheet ${className}${centered ? " is-centered" : ""}${compact ? " is-compact" : ""}`}
      >
        <header className="menu-sheet-head">
          <div className="flex min-w-0 flex-col gap-1">
            <h2
              id={titleId}
              className="font-serif-display text-[1.75rem] leading-tight text-ink"
            >
              {title}
            </h2>
            {subtitle && (
              <p className="text-[0.875rem] text-ink-muted">{subtitle}</p>
            )}
          </div>
          {closeButton && (
            <button
              type="button"
              onClick={onClose}
              aria-label={t("Close")}
              data-testid="sheet-close"
              className="menu-sheet-close"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                className="h-4 w-4"
                aria-hidden
              >
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </button>
          )}
        </header>
        <div
          className="menu-sheet-body"
          onFocus={(event) => {
            if (event.target.matches(".menu-input")) {
              event.target.scrollIntoView({
                block: event.target.closest("form") ? "center" : "nearest",
              });
            }
          }}
        >
          {children}
        </div>
      </div>
    </Overlay>
  );
}

import { useEffect, useState } from "react";
import { t } from "../i18n";

/** How long the words stand alone before saying the wait may be long. */
const EXPLAIN_AFTER_MS = 3000;
/** How long before a way back is offered. */
const OFFER_BACK_AFTER_MS = 8000;

/**
 * A few quiet words on the baize while a table opens. If it takes long (a
 * server that doesn't answer), a way back to Home appears; Escape goes back
 * at once, and so does the browser's or Android's Back when `onHistoryBack`
 * is given for a wait that has no address of its own.
 */
export function LoadingScreen({
  title,
  onBack,
  onHistoryBack,
}: {
  title: string;
  onBack: () => void;
  onHistoryBack?: () => void;
}) {
  const [explain, setExplain] = useState(false);
  const [offerBack, setOfferBack] = useState(false);

  useEffect(() => {
    const timers = [
      window.setTimeout(() => setExplain(true), EXPLAIN_AFTER_MS),
      window.setTimeout(() => setOfferBack(true), OFFER_BACK_AFTER_MS),
    ];
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, []);

  // The title's "…" is drawn as dots that take turns, so a long wait (a
  // sleeping server can take a minute to wake) still looks alive.
  const words = title.replace(/…$/, "");

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onBack();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onBack]);

  useEffect(() => {
    if (!onHistoryBack) return;
    window.addEventListener("popstate", onHistoryBack);
    return () => window.removeEventListener("popstate", onHistoryBack);
  }, [onHistoryBack]);

  return (
    <div
      className="loading-screen"
      role="status"
      aria-live="polite"
      data-testid="loading-screen"
    >
      <p className="font-serif-display text-[1.5rem] leading-tight text-ink">
        {words}
        {words !== title && (
          <span className="loading-dots" aria-hidden>
            <span>.</span>
            <span>.</span>
            <span>.</span>
          </span>
        )}
      </p>
      {explain && (
        <p className="loading-screen-note text-[0.875rem] text-ink-muted">
          {t("The server may take up to a minute to wake up.")}
        </p>
      )}
      {offerBack && (
        <div className="loading-screen-back">
          <button
            type="button"
            className="button-base button-secondary min-h-11 rounded-full px-5 text-[0.9375rem]"
            onClick={onBack}
          >
            {t("Back to Home")}
          </button>
        </div>
      )}
    </div>
  );
}

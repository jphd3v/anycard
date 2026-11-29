import type { CSSProperties } from "react";
import { AceFan } from "../AceFan";
import { SuitRule, Wordmark } from "../Wordmark";
import { LANGUAGES, t, type Language } from "../../i18n";

/**
 * The first screen of a new player, shown once: what AnyCard is, and the two
 * ways in. Where sign-in can't work there is only the one, against bots.
 */
export function Welcome({
  withFamily,
  language,
  onLanguage,
  onFamily,
  onPlay,
}: {
  /** Sign-in works here, so the family can play online. */
  withFamily: boolean;
  language: Language;
  onLanguage: (language: Language) => void;
  onFamily: () => void;
  onPlay: () => void;
}) {
  return (
    <section
      className="welcome"
      data-testid="welcome"
      aria-labelledby="welcome-title"
    >
      <div className="welcome-hero">
        <AceFan className="welcome-fan" />
        <h1 id="welcome-title" className="welcome-wordmark intro-rise">
          <Wordmark sheen />
        </h1>
        <SuitRule className="intro-fade" />
        <p
          className="welcome-lead intro-fade"
          style={{ "--rise-delay": "1.55s" } as CSSProperties}
        >
          {t(
            "Classic card games. Play with family and friends, or against the computer."
          )}
        </p>
      </div>
      <div
        className="welcome-choices intro-fade"
        style={{ "--rise-delay": "1.8s" } as CSSProperties}
      >
        {withFamily && (
          <button
            type="button"
            data-testid="welcome-family"
            onClick={onFamily}
            className="welcome-choice is-primary"
          >
            <span className="welcome-choice-text">
              <span className="welcome-choice-title">
                {t("Play with my family")}
              </span>
              <span className="welcome-choice-sub">
                {t("Sign in with your e-mail, then the family code")}
              </span>
            </span>
            <span aria-hidden>›</span>
          </button>
        )}
        <button
          type="button"
          data-testid="welcome-play"
          onClick={onPlay}
          className={`welcome-choice${withFamily ? "" : " is-primary"}`}
        >
          <span className="welcome-choice-text">
            <span className="welcome-choice-title">
              {withFamily ? t("Just play") : t("Start playing")}
            </span>
            <span className="welcome-choice-sub">
              {t("Against friendly bots, no account needed")}
            </span>
          </span>
          <span aria-hidden>›</span>
        </button>
        {withFamily && (
          <p className="welcome-note">
            {t("You can sign in later from Home.")}
          </p>
        )}
        <LanguageRow value={language} onChange={onLanguage} />
      </div>
    </section>
  );
}

/** The languages in one line, so a new player can switch before reading on. */
function LanguageRow({
  value,
  onChange,
}: {
  value: Language;
  onChange: (language: Language) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={t("Language")}
      className="welcome-languages"
    >
      {LANGUAGES.map((l) => (
        <button
          key={l.value}
          type="button"
          role="radio"
          lang={l.value}
          aria-checked={l.value === value}
          data-testid={`welcome-lang-${l.value}`}
          onClick={() => onChange(l.value)}
        >
          {l.label}
        </button>
      ))}
    </div>
  );
}

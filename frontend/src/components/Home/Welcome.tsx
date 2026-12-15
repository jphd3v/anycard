import type { CSSProperties } from "react";
import { useAtom } from "jotai";
import { musicEnabledAtom } from "../../state";
import { SwitchRow } from "./menuControls";
import { MenuIcons } from "./menuIcons";
import { Segmented } from "./Segmented";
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
  const [music, setMusic] = useAtom(musicEnabledAtom);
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
          style={{ "--rise-delay": "480ms" } as CSSProperties}
        >
          {t(
            "Classic card games. Play with family and friends, or against the computer."
          )}
        </p>
      </div>
      <div className="welcome-choices">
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
            {MenuIcons.next}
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
          {MenuIcons.next}
        </button>
        {withFamily && (
          <p className="welcome-note">
            {t("You can sign in later from Home.")}
          </p>
        )}
        <Segmented
          name="language"
          label={t("Language")}
          options={LANGUAGES}
          value={language}
          onChange={onLanguage}
          testIdPrefix="welcome-lang-"
        />
        <SwitchRow
          icon={MenuIcons.music}
          label={t("Music")}
          checked={music}
          onChange={() => setMusic((on) => !on)}
        />
      </div>
    </section>
  );
}

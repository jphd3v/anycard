import {
  Fragment,
  useCallback,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Overlay } from "./Overlay";
import { useReturnFocus } from "./useReturnFocus";

/** The four aces fanned over the splash, as on Home's welcome. */
import { AceFan } from "./AceFan";
import { SuitRule, Wordmark } from "./Wordmark";
import { copyToClipboard } from "../utils/clipboard";
import { MenuIcons } from "./Home/menuIcons";
import { useAtomValue } from "jotai";
import { backendRuntimeAtom } from "../state";
import { copiedVersionText, serverVersionLine } from "./aboutVersion";
import { t } from "../i18n";

interface Props {
  onClose: () => void;
}

/** Text with `{name}` slots filled by elements, such as links. */
function withParts(text: string, parts: Record<string, ReactNode>) {
  return text
    .split(/\{(\w+)\}/)
    .map((piece, i) =>
      i % 2 ? <Fragment key={i}>{parts[piece]}</Fragment> : piece
    );
}

const link =
  "font-medium text-[var(--turn-gold)] underline decoration-current/40 underline-offset-2 hover:decoration-current";

function External({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={link}>
      {children}
    </a>
  );
}

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="menu-label">{label}</h3>
      {children}
    </section>
  );
}

export function AboutOverlay({ onClose }: Props) {
  const commitHash =
    typeof __COMMIT_HASH__ !== "undefined" ? __COMMIT_HASH__ : "dev";
  const commitDate =
    typeof __COMMIT_DATE__ !== "undefined" ? __COMMIT_DATE__ : "";
  const serverLine = serverVersionLine(
    commitHash,
    useAtomValue(backendRuntimeAtom)
  );
  const [copied, setCopied] = useState(false);
  useReturnFocus();

  const versionText = commitDate
    ? `${commitHash} · ${commitDate} UTC`
    : commitHash;

  const handleCopyVersion = useCallback(async () => {
    if (!(await copyToClipboard(copiedVersionText(versionText, serverLine))))
      return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }, [versionText, serverLine]);

  return (
    <Overlay
      className="about-splash-layer"
      aria-label={t("About AnyCard")}
      onClick={onClose}
      data-testid="about-sheet"
    >
      <div className="about-splash">
        <button
          type="button"
          onClick={(event) => {
            // The button may sit outside the splash's box, where the
            // overlay would count the same tap as a backdrop tap.
            event.stopPropagation();
            onClose();
          }}
          aria-label={t("Close")}
          data-testid="sheet-close"
          className="menu-sheet-close about-splash-close"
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
        <header className="about-splash-hero">
          <AceFan className="about-fan" />
          <h2 className="about-wordmark intro-rise">
            <Wordmark sheen />
          </h2>
          <SuitRule className="intro-fade" />
          <p
            className="about-tagline intro-fade"
            style={{ "--rise-delay": "480ms" } as CSSProperties}
          >
            {t("Card games, on one device or online")}
          </p>
        </header>
        <div className="about-splash-body flex flex-col gap-6 text-[0.9375rem] leading-relaxed text-ink">
          <section className="flex flex-col gap-1">
            <p>
              {t(
                "AnyCard is a card game engine designed for implementing and playing almost any card game."
              )}
            </p>
            <p className="text-[0.875rem] text-ink-muted">
              Copyright &copy; 2025 JPH.
            </p>
          </section>

          <Section label={t("Licence")}>
            <p>
              {withParts(
                t(
                  "AnyCard is licensed under the {licence}. The source code is on {github}."
                ),
                {
                  licence: (
                    <External href="https://github.com/jphd3v/anycard/blob/main/LICENSE.txt">
                      GNU Affero General Public License v3.0
                    </External>
                  ),
                  github: (
                    <External href="https://github.com/jphd3v/anycard">
                      GitHub
                    </External>
                  ),
                }
              )}
            </p>
            <p className="text-[0.875rem] text-ink-muted">
              {t(
                "There is no warranty for the program; see the licence for details."
              )}
            </p>
          </Section>

          <Section label={t("Card artwork")}>
            <ul className="flex list-disc flex-col gap-1.5 pl-5">
              <li>
                <strong>{t("Russian")} (atlasnye)</strong>: CC0 1.0 Universal by
                Dmitry Fomin (
                <External href="https://commons.wikimedia.org/wiki/Category:SVG_Atlasnye_playing_cards">
                  Wikimedia
                </External>
                )
              </li>
              <li>
                <strong>Bresciane (brescia)</strong>: CC BY-SA 4.0 by ZZandro (
                <External href="https://commons.wikimedia.org/wiki/Category:Brescia_deck">
                  Wikimedia
                </External>
                )
              </li>
              <li>
                <strong>
                  {t("Classic, large")} / {t("Classic, compact")}{" "}
                  (digitaldesignlabs)
                </strong>
                : LGPL 3.0 by Mike Hall, Warren Lockhart, Chris Aguilar, Byron
                Knoll (
                <External href="https://github.com/digitaldesignlabs/responsive-playing-cards">
                  GitHub
                </External>
                )
              </li>
              <li>
                <strong>{t("Ornate")} (htdebeer)</strong>: LGPL-2.1 by Huub de
                Beer (
                <External href="https://github.com/htdebeer/SVG-cards">
                  GitHub
                </External>
                )
              </li>
              <li>
                <strong>{t("Traditional")} (notpeter)</strong>: Public Domain /
                WTFPL by Peter Tripp (notpeter) and Byron Knoll (
                <External href="https://github.com/notpeter/Vector-Playing-Cards">
                  GitHub
                </External>
                )
              </li>
              <li>
                <strong>
                  {t("Classic")} / {t("Classic for phones")} (RevK)
                </strong>
                : CC0 1.0 Universal by Adrian Kennard (
                <External href="https://www.me.uk/cards/makeadeck.cgi">
                  Make-a-deck
                </External>
                )
              </li>
              <li>
                <strong>Napoletane</strong>: CC0 1.0 Universal by linux1306 (
                <External href="https://www.pling.com/p/1262691">
                  Pling
                </External>
                ); jokers under CC BY by Roberto Tamburrino (
                <External href="https://www.gnome-look.org/p/1112182">
                  GNOME-Look
                </External>
                ).
              </li>
              <li>
                <strong>Card back and Jokers</strong> used in several sets: GNU
                LGPL v3.0 by David Bellot (
                <External href="https://commons.wikimedia.org/wiki/File:Card_back_01.svg">
                  Card back
                </External>
                ,{" "}
                <External href="https://commons.wikimedia.org/wiki/File:Joker_red_02.svg">
                  Red
                </External>{" "}
                and{" "}
                <External href="https://commons.wikimedia.org/wiki/File:Joker_black_02.svg">
                  Black
                </External>{" "}
                Jokers)
              </li>
            </ul>
          </Section>

          <Section label={t("Sounds")}>
            <p>
              {withParts(
                t(
                  "Card sounds adapted from {source} by Kenney Vleugels ({licence})."
                ),
                {
                  source: (
                    <External href="https://kenney.nl/assets/casino-audio">
                      Casino Audio
                    </External>
                  ),
                  licence: (
                    <External href="https://creativecommons.org/publicdomain/zero/1.0/">
                      CC0 1.0
                    </External>
                  ),
                }
              )}
            </p>
          </Section>

          <Section label={t("Rule sources")}>
            <p>
              {withParts(
                t(
                  "Many game rules are based on the documentation at {pagat}, edited by John McLeod."
                ),
                {
                  pagat: (
                    <External href="https://www.pagat.com">Pagat.com</External>
                  ),
                }
              )}
            </p>
          </Section>

          <footer className="flex flex-col items-center gap-1 pt-2 text-center text-ink-muted">
            <span className="text-[0.75rem] font-semibold">AnyCard Engine</span>
            <span className="text-[0.75rem]">
              © {new Date().getFullYear()} JPH · AGPLv3
            </span>
            <button
              type="button"
              onClick={() => void handleCopyVersion()}
              data-testid="about-version"
              data-done={copied || undefined}
              aria-label={t("Copy version {version}", {
                version: serverLine
                  ? `${versionText}, ${serverLine}`
                  : versionText,
              })}
              className="menu-pill-button mt-1 font-mono font-normal"
            >
              {copied ? MenuIcons.check : MenuIcons.copy}
              {serverLine ? (
                <span className="flex flex-col items-start py-1.5 text-left">
                  <span>{versionText}</span>
                  <span
                    data-testid="about-server-version"
                    className="text-[0.75rem] text-ink-muted"
                  >
                    {serverLine}
                  </span>
                </span>
              ) : (
                versionText
              )}
            </button>
          </footer>
        </div>
      </div>
    </Overlay>
  );
}

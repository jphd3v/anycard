import { Segmented } from "./Segmented";
import { useAtom } from "jotai";
import {
  cardSetAtom,
  moveTypeAtom,
  musicEnabledAtom,
  musicVolumeAtom,
  screenOrientationAtom,
  soundEnabledAtom,
} from "../../state";
import { CARD_SETS } from "../../cardSets";
import { Sheet } from "./Sheet";
import {
  Disclosure,
  MenuGroup,
  MenuRow,
  MenuSection,
  SwitchRow,
} from "./menuControls";
import { AdvancedSwitches } from "./AdvancedSwitches";
import { ServerAddress } from "./ServerAddress";
import { MenuIcons } from "./menuIcons";
import { useAccount, type Account } from "../../session/AccountContext";
import { IS_NATIVE_APP } from "../../connection/serverUrl";
import { useLanguage } from "../../hooks/useLanguage";
import { LANGUAGES, phrase, t } from "../../i18n";

const SCREEN_ORIENTATIONS = [
  { value: "auto", label: phrase("Auto") },
  { value: "portrait", label: phrase("Upright") },
  { value: "landscape", label: phrase("Sideways") },
] as const;

const MOVE_TYPES = [
  { value: "click", label: phrase("Tapping") },
  { value: "drag", label: phrase("Dragging") },
] as const;

/** Segmented options shown in the current language. */
const translated = <T,>(options: readonly { value: T; label: string }[]) =>
  options.map((o) => ({ ...o, label: t(o.label) }));

/**
 * One Settings screen, the same from Home and from a table: the account,
 * how AnyCard looks, the cards and how play works.
 */
export function SettingsSheet({
  isOffline,
  atTable,
  onOpenSignIn,
  onClose,
}: {
  isOffline: boolean;
  /** Opened over a table: signing in can't change the game being played. */
  atTable: boolean;
  onOpenSignIn: () => void;
  onClose: () => void;
}) {
  const account = useAccount();
  const [cardSetId, setCardSet] = useAtom(cardSetAtom);
  const [moveType, setMoveType] = useAtom(moveTypeAtom);
  const [soundEnabled, setSoundEnabled] = useAtom(soundEnabledAtom);
  const [musicEnabled, setMusicEnabled] = useAtom(musicEnabledAtom);
  const [musicVolume, setMusicVolume] = useAtom(musicVolumeAtom);
  const [orientation, setOrientation] = useAtom(screenOrientationAtom);

  return (
    <Sheet
      title={t("Settings")}
      onClose={onClose}
      testId="settings-sheet"
      className="settings-sheet"
    >
      {/* Signing out and the family code live here, and signing in after
          skipping it; where sign-in can't work there is nothing to show. */}
      {!atTable &&
        (account.identityMode === "user" ||
          (!isOffline && account.isIdentityAvailable)) && (
          <MenuSection label={t("Account")}>
            <AccountRow account={account} onOpenSignIn={onOpenSignIn} />
          </MenuSection>
        )}

      <div className="settings-options">
        <MenuSection label={t("Playing")}>
          <MenuGroup>
            <SwitchRow
              icon={MenuIcons.sound}
              label={t("Sounds")}
              checked={soundEnabled}
              onChange={() => setSoundEnabled((on) => !on)}
            />
            <SwitchRow
              icon={MenuIcons.music}
              label={t("Music")}
              sub="Evening Light"
              checked={musicEnabled}
              onChange={() => setMusicEnabled((on) => !on)}
            />
            {musicEnabled && (
              <label className="menu-row music-volume">
                <span>{t("Music volume")}</span>
                <input
                  type="range"
                  min="1"
                  max="100"
                  value={musicVolume}
                  aria-valuetext={`${musicVolume}%`}
                  onChange={(event) =>
                    setMusicVolume(event.target.valueAsNumber)
                  }
                />
              </label>
            )}
            <div className="menu-row flex-wrap">
              <span className="menu-row-icon">{MenuIcons.move}</span>
              <span className="menu-row-title flex-1">
                {t("Move cards by")}
              </span>
              <Segmented
                name="move-type"
                label={t("Move cards by")}
                options={translated(MOVE_TYPES)}
                value={moveType}
                onChange={setMoveType}
              />
            </div>
            {/* Only the app can hold the screen one way; a browser cannot. */}
            {IS_NATIVE_APP && (
              <div className="menu-row flex-wrap">
                <span className="menu-row-icon">{MenuIcons.screen}</span>
                <span className="menu-row-title flex-1">{t("Screen")}</span>
                <Segmented
                  name="screen-orientation"
                  label={t("Screen")}
                  options={translated(SCREEN_ORIENTATIONS)}
                  value={orientation}
                  onChange={setOrientation}
                />
              </div>
            )}
          </MenuGroup>
        </MenuSection>

        <LanguageSection />

        <Disclosure
          icon={MenuIcons.tools}
          label={t("Advanced options")}
          sub={t("Highlights, dealing")}
        >
          <AdvancedSwitches />
          {IS_NATIVE_APP && <ServerAddress />}
        </Disclosure>
      </div>

      <MenuSection label={t("Cards")}>
        <div
          role="radiogroup"
          aria-label={t("Cards")}
          className="settings-decks"
        >
          {CARD_SETS.map((set) => {
            const base = `/cards/${set.path ?? set.id}`;
            return (
              <label key={set.id} className="settings-deck-option">
                <input
                  type="radio"
                  name="cards"
                  value={set.id}
                  checked={cardSetId === set.id}
                  onChange={() => setCardSet(set.id)}
                  className="sr-only"
                />
                <span className="settings-deck" aria-hidden>
                  <img src={`${base}/AS.svg`} alt="" loading="lazy" />
                  <img src={`${base}/KH.svg`} alt="" loading="lazy" />
                </span>
                <span>{t(set.label)}</span>
              </label>
            );
          })}
        </div>
      </MenuSection>
    </Sheet>
  );
}

/** The app's language: the device's, or one chosen here. */
function LanguageSection() {
  const language = useLanguage();
  return (
    <MenuSection label={t("Language")}>
      <MenuGroup>
        <SwitchRow
          icon={MenuIcons.language}
          label={t("Use the device's language")}
          checked={language.followsDevice}
          onChange={() =>
            language.set(language.followsDevice ? language.value : null)
          }
        />
        <div className="menu-row">
          <Segmented
            name="language"
            label={t("Language")}
            options={LANGUAGES}
            value={language.value}
            onChange={language.set}
          />
        </div>
      </MenuGroup>
    </MenuSection>
  );
}

function AccountRow({
  account,
  onOpenSignIn,
}: {
  account: Account;
  onOpenSignIn: () => void;
}) {
  if (account.identityMode === "user") {
    return (
      <MenuGroup>
        <div className="flex flex-wrap items-center gap-3 px-4 py-3.5">
          <span
            aria-hidden
            className="grid h-12 w-12 flex-none place-items-center rounded-full border-2 border-[var(--turn-gold)] bg-[var(--felt)] text-[1.125rem] font-bold text-[var(--felt-ink)]"
          >
            {(account.profileName ?? account.identityLabel)
              .slice(0, 1)
              .toUpperCase()}
          </span>
          <span className="flex min-w-0 flex-1 basis-52 flex-col gap-0.5 [overflow-wrap:anywhere]">
            <span className="font-semibold text-ink">
              {account.profileName ?? account.identityLabel}
            </span>
            {account.profileName && (
              <span className="text-[0.8125rem] text-ink-muted">
                {account.identityLabel}
              </span>
            )}
            <span className="text-[0.8125rem] text-ink-muted">
              {account.familyNeeded
                ? t("Family code not entered yet")
                : t("Family code entered")}
            </span>
          </span>
          <button
            type="button"
            onClick={account.onSignOut}
            disabled={account.authBusy}
            className="ml-auto min-h-11 flex-none rounded-xl border border-[var(--menu-line)] bg-surface-2 px-4 text-[0.875rem] font-semibold text-ink"
          >
            {t("Sign out")}
          </button>
        </div>
        {account.familyNeeded && (
          <MenuRow
            icon={MenuIcons.person}
            testId="settings-sign-in"
            title={t("Enter the family code")}
            sub={t("Asked once, to play together online")}
            onClick={onOpenSignIn}
          />
        )}
      </MenuGroup>
    );
  }
  return (
    <MenuGroup>
      <MenuRow
        icon={MenuIcons.person}
        testId="settings-sign-in"
        title={t("Sign in")}
        sub={t("To play with your family online")}
        onClick={onOpenSignIn}
      />
    </MenuGroup>
  );
}

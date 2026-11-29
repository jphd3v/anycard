import type { AvailableGame, ServerConnectionState } from "../../state";
import type { MyGame } from "../../session/myGames";
import type { FamilyPerson, OpenTable } from "../../../../shared/schemas";
import { useAccount } from "../../session/AccountContext";
import { FamilyAround } from "./FamilyAround";
import { GameList } from "./GameList";
import { OpenTables } from "./OpenTables";
import { YourGames } from "./YourGames";
import { ServerStatus } from "./ServerStatus";
import { MenuIcons } from "./menuIcons";
import { LogoMark, Wordmark } from "../Wordmark";
import { useShownConnection } from "../../hooks/useShownConnection";
import { t } from "../../i18n";
import { gameWords } from "../../i18n/gameText";

type HomeScreenProps = {
  isOffline: boolean;
  /** Whether the server can be reached; null in a build without one. */
  connection: ServerConnectionState | null;
  isLoading: boolean;
  games: AvailableGame[];
  myGames: MyGame[];
  onContinue: (game: MyGame) => void;
  onOpenMyGames: () => void;
  onSelectGame: (game: AvailableGame) => void;
  onRetry: () => void;
  onOpenSettings: () => void;
  onOpenSignIn: () => void;
  onOpenAbout: () => void;
  /** The family, once this player is in it; null while they are not. */
  family: { people: FamilyPerson[]; myUserId: string | null } | null;
  /** Family tables with a free seat; null where this player can't join. */
  openTables: OpenTable[] | null;
  onJoinTable: (table: OpenTable) => void;
};

function GearIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-5 w-5"
      aria-hidden
    >
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </svg>
  );
}

/**
 * The first screen: your games to pick up, the family, then every game with
 * filters. One column on a phone held upright; two panes when it is on its
 * side and on larger screens, games on the right.
 */
export function HomeScreen({
  isOffline,
  connection,
  isLoading,
  games,
  myGames,
  onContinue,
  onOpenMyGames,
  onSelectGame,
  onRetry,
  onOpenSettings,
  onOpenSignIn,
  onOpenAbout,
  family,
  openTables,
  onJoinTable,
}: HomeScreenProps) {
  const account = useAccount();
  // Sign-in works here: a build with a server, sign-in on.
  const canSignIn = !isOffline && account.isIdentityAvailable;
  const now = Date.now();
  const nameOf = (rulesId: string) =>
    gameWords(
      rulesId,
      games.find((game) => game.id === rulesId)?.name ?? rulesId
    );
  const signedIn = account.identityMode === "user";
  const shownConnection = useShownConnection(connection);
  const serverOffline = shownConnection === "offline";
  // The family is the server's to tell: nothing shows until it answers.
  const showFamily = !isOffline && connection === "online";
  const showInvite =
    showFamily && canSignIn && (!signedIn || account.familyNeeded);
  const name = account.profileName ?? account.identityLabel.split("@")[0];
  // Tables the player could join, not ones they already sit at.
  const joinable = (openTables ?? []).filter(
    (table) => !myGames.some((game) => game.gameId === table.gameId)
  );

  return (
    <div data-testid="home" className="home">
      <div className="home-pane home-pane-main">
        <header className="flex min-h-12 items-center gap-3">
          <h1 className="flex items-center gap-2.5 font-serif-display text-[1.75rem] leading-none">
            <LogoMark />
            <Wordmark />
          </h1>
          <ServerStatus connection={shownConnection} />
          {signedIn ? (
            <button
              type="button"
              data-testid="account-button"
              onClick={onOpenSettings}
              aria-haspopup="dialog"
              aria-label={t("{name}: account and settings", { name })}
              className="profile-chip"
            >
              <span className="profile-avatar" aria-hidden>
                {name.slice(0, 1).toUpperCase()}
              </span>
              <span className="max-w-[9rem] truncate">{name}</span>
            </button>
          ) : canSignIn ? null : (
            <button
              type="button"
              data-testid="account-button"
              onClick={onOpenSettings}
              aria-haspopup="dialog"
              aria-label={t("Settings")}
              className="menu-icon-button ml-auto"
            >
              <GearIcon />
            </button>
          )}
        </header>

        {myGames.length > 0 && (
          <YourGames
            games={myGames}
            nameOf={nameOf}
            now={now}
            onContinue={onContinue}
            onOpenAll={onOpenMyGames}
          />
        )}

        {serverOffline && (
          <div
            data-testid="family-offline"
            className="menu-card flex min-h-12 flex-col justify-center gap-0.5 px-4 py-2.5"
          >
            <span className="text-[0.9375rem] font-semibold text-ink">
              {t("Offline. Trying again…")}
            </span>
            <span className="text-[0.8125rem] text-ink-muted">
              {t(
                "Games against bots work as usual. Family play is back when you're online."
              )}
            </span>
          </div>
        )}

        {showFamily && (family || joinable.length > 0) && (
          <section
            aria-labelledby="family-heading"
            className="flex flex-col gap-3"
          >
            <h2 id="family-heading" className="home-section-title">
              {t("Family")}
            </h2>
            {family && (
              <FamilyAround
                people={family.people}
                myUserId={family.myUserId}
                now={now}
              />
            )}
            <OpenTables tables={joinable} onJoin={onJoinTable} />
          </section>
        )}

        {showInvite && (
          <section className="family-invite">
            <span className="text-[1rem] font-semibold text-ink">
              {t("Play with your family")}
            </span>
            <span className="text-[0.875rem] text-ink-muted">
              {signedIn
                ? t(
                    "Enter the family code once. Then you see who's around and join their tables."
                  )
                : t(
                    "Sign in and enter the family code once. Then you see who's around and join their tables."
                  )}
            </span>
            <button
              type="button"
              data-testid="family-sign-in"
              onClick={onOpenSignIn}
              className="menu-button-gold !w-auto self-start px-6"
            >
              {signedIn ? t("Enter the family code") : t("Sign in")}
            </button>
          </section>
        )}
      </div>

      <div className="home-pane home-pane-games">
        <GameList
          games={games}
          isLoading={isLoading}
          onSelect={onSelectGame}
          onRetry={onRetry}
        />
      </div>

      <footer className="home-footer">
        <span className="flex gap-2">
          <button
            type="button"
            data-testid="home-settings"
            onClick={onOpenSettings}
            aria-haspopup="dialog"
            className="footer-button"
          >
            {MenuIcons.gear}
            {t("Settings")}
          </button>
          <button
            type="button"
            data-testid="home-about"
            onClick={onOpenAbout}
            aria-haspopup="dialog"
            className="footer-button"
          >
            {MenuIcons.info}
            {t("About")}
          </button>
        </span>
        <span data-testid="home-copyright">
          © {new Date().getFullYear()} JPH · AGPLv3 ·{" "}
          {typeof __COMMIT_HASH__ !== "undefined" ? __COMMIT_HASH__ : "dev"}
        </span>
      </footer>
    </div>
  );
}

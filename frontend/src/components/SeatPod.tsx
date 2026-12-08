import type { SeatPresence } from "../../../shared/schemas";
import { useContext } from "react";
import { SuitText } from "./SuitText";
import { SeatChoiceContext } from "../table/seatChoice";
import { t } from "../i18n";
import { say } from "../i18n/gameText";
import type { Text } from "../../../shared/phrase";

type Props = {
  seatId: string;
  /** The game's name for the seat, such as "North" or "Player 2". */
  name: string;
  /** The person who holds the seat, by their family name. */
  holder?: string;
  /** Whether the person is at the table; nothing for bots and offline. */
  presence?: SeatPresence;
  isMine: boolean;
  isBot: boolean;
  isTurn: boolean;
  cardCount: number;
  /** The game's note on the seat, such as tricks or points taken. */
  status?: Text;
  /** The seat's part in this deal, after its name, such as "dummy". */
  role?: Text;
  /** The seat's calls in the auction under way, oldest first. */
  calls?: Text[];
  /** Where a move this seat makes is called out; beside the pod by default. */
  calloutSide?: "above" | "below";
};

/**
 * The seat's mark, from the game's name for it even on the viewer's own pod,
 * which already says "You": "Player 2" reads as 2, so numbered seats tell
 * apart; others go by first letter, as S for South.
 */
function initialOf(name: string): string {
  const words = name.trim().split(/\s+/);
  const last = words[words.length - 1] ?? "";
  if (words.length > 1 && /^\d+$/.test(last)) return last;
  return (words[0] ?? "?").charAt(0).toUpperCase();
}

/** A player at the table: who they are, their cards, and whose turn it is. */
export function SeatPod({
  seatId,
  name,
  isMine,
  isBot,
  isTurn,
  cardCount,
  status: gameStatus,
  role: gameRole,
  calls: gameCalls = [],
  calloutSide,
  holder,
  presence,
}: Props) {
  const role = say(gameRole);
  const calls = gameCalls.map(say);
  const shownName = isMine ? t("You") : (holder ?? name);
  const mark =
    holder && !isMine ? holder.trim().charAt(0).toUpperCase() : initialOf(name);
  const away = presence === "away" && !isMine;
  const open = presence === "open" && !isMine;
  const sitAt = useContext(SeatChoiceContext);
  const canSit = open && !!sitAt;
  // Whose turn it is shows as the gold ring, and whether a seat is a bot only
  // to assistive tech and on hover: the pod keeps to a name and the counts.
  const status = [
    open
      ? t("Open seat")
      : away
        ? t("Away")
        : isBot && holder && !isMine
          ? t("Bot playing")
          : null,
    cardCount === 1
      ? t("1 card")
      : cardCount > 1
        ? t("{n} cards", { n: cardCount })
        : null,
    say(gameStatus) || null,
  ]
    .filter(Boolean)
    .join(" · ");
  // Like bidding cards in front of a player: the last few, newest last.
  const shownCalls = calls.slice(-4);
  const about = [
    shownName,
    role,
    calls.length ? t("said {calls}", { calls: calls.join(", ") }) : null,
    isBot ? t("bot") : null,
    isTurn ? t("playing") : null,
  ]
    .filter(Boolean)
    .join(", ");
  const label = status ? `${about}: ${status}` : about;
  // Before the deal an open seat is a button: the viewer may move there.
  const Pod = canSit ? "button" : "div";
  const sitLabel = t("Sit here: {name}", { name: shownName });
  return (
    <Pod
      {...(canSit
        ? { type: "button" as const, onClick: () => sitAt?.(seatId) }
        : {})}
      className={`seat-pod${isTurn ? " is-turn" : ""}${isMine ? " is-mine" : ""}${away ? " is-away" : ""}${open ? " is-open" : ""}${canSit ? " is-choosable" : ""}`}
      data-testid="seat-pod"
      data-seat-id={seatId}
      data-callout-side={calloutSide}
      aria-label={canSit ? sitLabel : label}
      title={canSit ? sitLabel : label}
    >
      <span className="seat-pod-avatar" aria-hidden="true">
        {open ? "+" : mark}
        {away && <span className="seat-pod-away" />}
      </span>
      <span className="seat-pod-text">
        <span className="seat-pod-name">
          {shownName}
          {role && (
            <span className="seat-pod-role">
              <span className="seat-pod-role-dot">· </span>
              {role}
            </span>
          )}
        </span>
        {status && (
          <span className="seat-pod-status">
            <SuitText text={status} />
          </span>
        )}
      </span>
      {shownCalls.length > 0 && (
        <span className="seat-pod-calls" data-testid="seat-calls">
          {shownCalls.map((call, index) => (
            <span
              key={`${calls.length - shownCalls.length + index}`}
              className={`seat-pod-call${index === shownCalls.length - 1 ? " is-latest" : ""}`}
            >
              <SuitText text={call} />
            </span>
          ))}
        </span>
      )}
    </Pod>
  );
}

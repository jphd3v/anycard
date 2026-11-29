import type { GameLayout, PileView } from "../../../shared/schemas";
import { language, phrase, t } from "../i18n";
import { gameWords, say } from "../i18n/gameText";

type Seat = { seatId: string; name?: string };

export type PileNaming = {
  layout: GameLayout | null;
  seats: readonly Seat[] | undefined;
  viewerSeatId: string | null;
};

const MIDDLE_NAMES: Record<string, string> = {
  stock: phrase("the stock"),
  discard: phrase("the discard pile"),
  play: phrase("the table"),
  aside: phrase("the cards set aside"),
};

type Whose = "mine" | "seat" | "myTeam" | "team";
type What = "hand" | "won" | "cards";

/**
 * Whole names, whose and what together, since languages put the owner in
 * different places and forms. `{name}` is one player, `{names}` a team.
 */
const SEAT_PILE_NAMES: Record<Whose, Record<What, string>> = {
  mine: {
    hand: phrase("your hand"),
    won: phrase("your won cards"),
    cards: phrase("your cards"),
  },
  seat: {
    hand: phrase("{name}'s hand"),
    won: phrase("{name}'s won cards"),
    cards: phrase("{name}'s cards"),
  },
  myTeam: {
    hand: phrase("your team's hand"),
    won: phrase("your team's won cards"),
    cards: phrase("your team's cards"),
  },
  team: {
    hand: phrase("{names}'s hand"),
    won: phrase("{names}'s won cards"),
    cards: phrase("{names}'s cards"),
  },
};

/**
 * What a pile is called wherever it is named to a player: on the table, in
 * the turn prompt and in the menu. The name the rules give it during play
 * comes first, then the layout's, then one from its role and whose it is,
 * so no player ever reads a pile's id.
 */
export function pileName(
  pile: Pick<PileView, "id" | "label" | "role" | "ownerId" | "team">,
  { layout, seats, viewerSeatId }: PileNaming
): string {
  if (pile.label) return say(pile.label);
  const styled = layout?.pileStyles?.[pile.id]?.label;
  if (styled) return gameWords(null, styled);

  const role = pile.role ?? "";
  const middle = MIDDLE_NAMES[role];
  if (middle) return t(middle);

  const seatName = (seatId: string) =>
    gameWords(
      null,
      seats?.find((seat) => seat.seatId === seatId)?.name ?? ""
    ) || t("another player");
  const team = pile.ownerId ? [] : (pile.team ?? []);
  const whose: Whose | null = pile.ownerId
    ? pile.ownerId === viewerSeatId
      ? "mine"
      : "seat"
    : team.length === 0
      ? null
      : viewerSeatId && team.includes(viewerSeatId)
        ? "myTeam"
        : "team";
  if (!whose) return t("the table");
  const what: What = role === "hand" || role === "won" ? role : "cards";
  return t(SEAT_PILE_NAMES[whose][what], {
    name: pile.ownerId ? seatName(pile.ownerId) : "",
    names: new Intl.ListFormat(language(), { type: "conjunction" }).format(
      team.map(seatName)
    ),
  });
}

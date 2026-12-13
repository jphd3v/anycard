import { isOver } from "../../../shared/outcome";
import type { GameLayout, GameView } from "../../../shared/schemas";
import { pileName } from "./pileName";
import { t } from "../i18n";
import { say, seatName } from "../i18n/gameText";
import { turnSeat } from "./turnSeat";

const either = (names: string[]) =>
  names.length <= 1
    ? (names[0] ?? "")
    : t("{first} or {last}", {
        first: names.slice(0, -1).join(", "),
        last: names[names.length - 1],
      });

/**
 * One line saying what is happening at the table, for any game: whose turn
 * it is and, on the viewer's turn, what they can do, built from their legal
 * moves and the names of the piles involved. Null when there is nothing to say.
 */
export function turnPrompt(
  view: GameView,
  viewerSeatId: string,
  layout: GameLayout | null
): string | null {
  if (isOver(view)) return null;
  const nameOf = (seatId: string) => seatName(view.seats ?? [], seatId);
  if (view.currentPlayer && view.currentPlayer !== viewerSeatId) {
    const seatId = turnSeat(view, viewerSeatId) ?? view.currentPlayer;
    const away =
      view.seats?.find((seat) => seat.seatId === view.currentPlayer)
        ?.presence === "away";
    // The server gives an away player's turn to a bot after a minute
    // (AWAY_TURN_MS), so the others know the table goes on.
    return away
      ? t("{name} is away; a bot plays for them in a minute", {
          name: nameOf(seatId),
        })
      : t("{name} is playing", { name: nameOf(seatId) });
  }
  const legal = view.legalIntents ?? [];
  if (legal.length === 0) {
    return view.currentPlayer === viewerSeatId ? t("Your turn") : null;
  }
  if (view.prompt) return t("Your turn: {what}", { what: say(view.prompt) });

  const nameOfPile = (id: string) => {
    const pile = view.piles.find((p) => p.id === id);
    return pile
      ? pileName(pile, { layout, seats: view.seats, viewerSeatId })
      : t("the table");
  };
  const pileOf = (id: string) => view.piles.find((pile) => pile.id === id);
  const isOwn = (id: string) => pileOf(id)?.ownerId === viewerSeatId;
  const takeFrom = new Set<string>();
  const playTo = new Set<string>();
  // Moves between the viewer's own piles that reach their table cards, such
  // as setting out face-up cards or putting a drawn card into a grid.
  const swapFrom = new Set<string>();
  for (const intent of legal) {
    if (intent.type !== "move") continue;
    if (!isOwn(intent.fromPileId)) takeFrom.add(nameOfPile(intent.fromPileId));
    else if (!isOwn(intent.toPileId)) playTo.add(nameOfPile(intent.toPileId));
    else if (
      pileOf(intent.fromPileId)?.role === "tableau" ||
      pileOf(intent.toPileId)?.role === "tableau"
    ) {
      swapFrom.add(intent.fromPileId);
    }
  }
  const parts: string[] = [];
  if (takeFrom.size)
    parts.push(t("take a card from {piles}", { piles: either([...takeFrom]) }));
  if (swapFrom.size) {
    // One card waiting in a pile of its own is the card just taken.
    const [only] = swapFrom;
    const taken =
      swapFrom.size === 1 &&
      pileOf(only)?.role !== "tableau" &&
      pileOf(only)?.cards.length === 1;
    parts.push(
      taken
        ? t("swap it into your cards")
        : t("swap a card with your table cards")
    );
  }
  if (playTo.size) {
    parts.push(
      playTo.size <= 2
        ? t("play a card to {piles}", { piles: either([...playTo]) })
        : t("play a card")
    );
  }
  // The bar shows the buttons right under the line, so it never repeats
  // their labels: they can be long and carry symbols.
  const actionCount = new Set(
    legal.flatMap((intent) => (intent.type === "action" ? [intent.action] : []))
  ).size;
  if (actionCount === 1) parts.push(t("use the button"));
  else if (actionCount > 1) {
    parts.push(
      parts.length ? t("choose an action") : t("choose from the options")
    );
  }
  return parts.length
    ? t("Your turn: {what}", {
        what: parts.reduce((first, then) =>
          t("{first}, or {then}", { first, then })
        ),
      })
    : t("Your turn");
}

/**
 * The state the prompt is worded from. While another seat's move is still
 * shown, the shown state, so the line names them until their cards land; on
 * the viewer's turn, the newest state, which names the viewer's move at once
 * and moves on to the next seat as soon as they play.
 */
export function promptView(
  shown: GameView,
  latest: GameView | null,
  viewerSeatId: string
): GameView {
  return shown.currentPlayer === viewerSeatId && latest ? latest : shown;
}

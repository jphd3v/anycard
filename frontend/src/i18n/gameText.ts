/**
 * Text from the rules and the engine, in the player's language. A phrase is
 * looked up in the open game's own table, then in the app's, and falls back
 * to its English key; a plain string is shown as it is. Games bring their
 * tables with the catalog (name, tagline) and their definition (everything).
 */
import {
  isPhrase,
  phrase,
  renderText,
  type Text,
} from "../../../shared/phrase";
import type { GameTranslations, SeatView } from "../../../shared/schemas";
import { language, TRANSLATIONS } from "./index";

const games = new Map<string, Record<string, Record<string, string>>>();

let activeGame: string | null = null;

type NamedSeat = Pick<SeatView, "seatId" | "name" | "ownerLabel">;

let activeSeats: readonly NamedSeat[] = [];

/** Adds a game's tables, merged over what the game brought before. */
export function addGameTranslations(
  rulesId: string,
  translations: GameTranslations | undefined
): void {
  if (!translations) return;
  const tables = games.get(rulesId) ?? {};
  for (const [lang, table] of Object.entries(translations)) {
    tables[lang] = { ...tables[lang], ...table };
  }
  games.set(rulesId, tables);
}

/** The game whose text the table shows, and its seats; set while the app renders. */
export function setActiveGame(
  rulesId: string | null,
  seats: readonly NamedSeat[] = []
): void {
  activeGame = rulesId;
  activeSeats = seats;
}

/**
 * How the table names a seat: the person who holds it, else the seat's name
 * in the player's language ("Pohjoinen", "Pelaaja 1").
 */
export function seatName(seats: readonly NamedSeat[], seatId: string): string {
  const seat = seats.find((item) => item.seatId === seatId);
  return seat?.ownerLabel ?? gameWords(null, seat?.name ?? seatId);
}

function lookup(rulesId: string | null) {
  const lang = language();
  if (lang === "en") return (key: string) => key;
  const game = rulesId ? games.get(rulesId)?.[lang] : undefined;
  const app = TRANSLATIONS[lang];
  return (key: string) => game?.[key] ?? app[key] ?? key;
}

/** Text from the open game or the engine, in the player's language. */
export function say(text: Text | null | undefined): string {
  if (text == null) return "";
  return renderText(text, lookup(activeGame), (seat) =>
    seatName(activeSeats, seat)
  );
}

/**
 * A game's own words named in its files rather than sent as a phrase: its
 * name, tagline and description, and the labels in its layout.
 */
export function gameWords(rulesId: string | null, english: string): string {
  return renderText(phrase(english), lookup(rulesId ?? activeGame));
}

/** For text that is either a phrase or plain: whether it reads the same. */
export const sameText = (a: Text | undefined, b: Text | undefined) =>
  a === b ||
  (isPhrase(a) && isPhrase(b) && JSON.stringify(a) === JSON.stringify(b));

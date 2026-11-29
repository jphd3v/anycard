/**
 * Text the rules and the engine send to players. A plain string is shown as
 * it is (a name, a number, a card); a `Phrase` is translated on the player's
 * device. Its key is the English text, with `{name}` placeholders filled from
 * `params`; a param that is itself a phrase is translated too ("Choose
 * {suit}" with the suit's name). Every viewer gets the same phrase and reads
 * it in their own language.
 */
export type Phrase = {
  key: string;
  params?: Readonly<Record<string, PhraseParam>>;
};

/**
 * A seat named in a phrase. Each device shows it the way the table names the
 * seat: the person who holds it, else the seat's name in the player's
 * language. English text without a table (logs, tests) shows the seat id.
 */
export type SeatRef = { seat: string };

export type PhraseParam = string | number | Phrase | SeatRef;

export type Text = string | Phrase;

/** The languages besides English that the app and each game are translated into. */
export const TRANSLATED_LANGUAGES = ["fi", "es", "it"] as const;

export function phrase(
  key: string,
  params?: Readonly<Record<string, PhraseParam>>
): Phrase {
  return params ? { key, params } : { key };
}

export const seatRef = (seat: string): SeatRef => ({ seat });

/** Text that is only a seat's name, as in a scoreboard's player column. */
export const seatText = (seat: string): Phrase =>
  phrase("{seat}", { seat: seatRef(seat) });

export const isSeatRef = (value: unknown): value is SeatRef =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as { seat?: unknown }).seat === "string";

export const isPhrase = (value: unknown): value is Phrase =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as { key?: unknown }).key === "string";

/**
 * Text that names seats with plain strings, its seat id or its name ("P1",
 * "North"), with each such param turned into a seat reference. For text a
 * game keeps in its state, which saved games fix as it was written.
 */
export function withSeatRefs(
  text: Text,
  seats: readonly { id: string; name?: string }[]
): Text {
  if (typeof text === "string" || !text.params) return text;
  const seatOf = (value: string) =>
    seats.find((seat) => seat.id === value || seat.name === value)?.id;
  const params: Record<string, PhraseParam> = {};
  for (const [name, value] of Object.entries(text.params)) {
    const seat = typeof value === "string" ? seatOf(value) : undefined;
    params[name] = seat
      ? seatRef(seat)
      : isPhrase(value)
        ? withSeatRefs(value, seats)
        : value;
  }
  return phrase(text.key, params);
}

/**
 * Renders text with each phrase looked up by `lookup` (English: the key
 * itself), each seat named by `seatName` and the placeholders filled.
 */
export function renderText(
  text: Text | PhraseParam,
  lookup: (key: string) => string = (key) => key,
  seatName: (seat: string) => string = (seat) => seat
): string {
  if (typeof text === "string") return text;
  if (typeof text === "number") return String(text);
  if (isSeatRef(text)) return seatName(text.seat);
  const template = lookup(text.key);
  const params = text.params;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (m, name: string) =>
    name in params ? renderText(params[name], lookup, seatName) : m
  );
}

/** The text in English: for logs, tests and the server's own messages. */
export const english = (text: Text): string => renderText(text);

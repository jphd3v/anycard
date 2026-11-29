/**
 * Player-facing text in the player's language. The English text is the key, so
 * code reads as English; each other language has a table from English to its
 * own text. `{name}` placeholders are filled from `params`. Sentences that name
 * a player get their own key, since other languages inflect differently.
 */
import { es } from "./es";
import { fi } from "./fi";
import { it } from "./it";

export type Language = "en" | "fi" | "es" | "it";

/** Each language named in itself, as players look for it. */
export const LANGUAGES: readonly { value: Language; label: string }[] = [
  { value: "en", label: "English" },
  { value: "fi", label: "Suomi" },
  { value: "es", label: "Español" },
  { value: "it", label: "Italiano" },
];

export type Translations = Readonly<Record<string, string>>;

export const TRANSLATIONS: Record<Exclude<Language, "en">, Translations> = {
  fi,
  es,
  it,
};

export const isLanguage = (v: unknown): v is Language =>
  LANGUAGES.some((l) => l.value === v);

/** The device's language when the app has it, otherwise English. */
export function deviceLanguage(): Language {
  try {
    const tags =
      typeof navigator === "undefined"
        ? []
        : [...(navigator.languages ?? []), navigator.language];
    for (const tag of tags) {
      const code = tag?.slice(0, 2).toLowerCase();
      if (isLanguage(code)) return code;
    }
  } catch {
    // No navigator (tests, workers): English.
  }
  return "en";
}

let current: Language = deviceLanguage();

export const language = () => current;

export function setLanguage(l: Language) {
  current = l;
  if (typeof document !== "undefined") document.documentElement.lang = l;
}

export type Params = Record<string, string | number>;

function fill(text: string, params?: Params): string {
  return params
    ? text.replace(/\{(\w+)\}/g, (m, name: string) =>
        name in params ? String(params[name]) : m
      )
    : text;
}

export function t(key: string, params?: Params): string {
  const text = current === "en" ? key : (TRANSLATIONS[current][key] ?? key);
  return fill(text, params);
}

/** Marks text for translation where it is defined; `t` translates it where it is shown. */
export const phrase = (key: string) => key;

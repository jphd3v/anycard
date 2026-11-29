import { useAtom } from "jotai";
import { languageChoiceAtom } from "../state";
import {
  deviceLanguage,
  isLanguage,
  language,
  setLanguage,
  type Language,
} from "../i18n";

/**
 * The app's language: the one chosen in Settings, else the device's. Read at
 * the top of the app, so a change re-renders every screen in the new language.
 */
export function useLanguage() {
  const [choice, setChoice] = useAtom(languageChoiceAtom);
  const value: Language = isLanguage(choice) ? choice : deviceLanguage();
  // Set while rendering, before any child calls `t`.
  if (
    language() !== value ||
    (typeof document !== "undefined" && document.documentElement.lang !== value)
  )
    setLanguage(value);
  return {
    value,
    followsDevice: !isLanguage(choice),
    /** Null follows the device again. */
    set: (l: Language | null) => setChoice(l),
  };
}

import type { atomWithStorage } from "jotai/utils";
import { CARD_SETS, type CardSetId } from "../cardSets";

type CardSetStorage = NonNullable<
  Parameters<typeof atomWithStorage<CardSetId>>[2]
>;

type StringStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/**
 * Keeps the chosen card set as its plain id, as installed apps already hold
 * it (the other settings are JSON). A stored id the app no longer offers, or
 * storage that cannot be read, gives the default.
 */
export function createCardSetStorage(
  getStorage: () => StringStorage | undefined
): CardSetStorage {
  return {
    getItem: (key, initialValue) => {
      try {
        const stored = getStorage()?.getItem(key);
        return CARD_SETS.find((set) => set.id === stored)?.id ?? initialValue;
      } catch {
        return initialValue;
      }
    },
    setItem: (key, value) => {
      try {
        getStorage()?.setItem(key, value);
      } catch {
        // The choice still holds for this session.
      }
    },
    removeItem: (key) => {
      try {
        getStorage()?.removeItem(key);
      } catch {
        // Nothing was stored that could be removed.
      }
    },
  };
}

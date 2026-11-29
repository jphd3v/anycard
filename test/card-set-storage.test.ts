import { test } from "node:test";
import assert from "node:assert/strict";
import { CARD_SETS, DEFAULT_CARD_SET } from "../frontend/src/cardSets.js";
import { createCardSetStorage } from "../frontend/src/utils/cardSetStorage.js";

const memory = (initial: Record<string, string> = {}) => {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
    data,
  };
};

const other = CARD_SETS.find((set) => set.id !== DEFAULT_CARD_SET)!.id;

test("a stored card set id, as installed apps hold it, is read as it is", () => {
  const storage = createCardSetStorage(() => memory({ "card-set": other }));
  assert.equal(storage.getItem("card-set", DEFAULT_CARD_SET), other);
});

test("nothing stored, or an id the app no longer offers, gives the default", () => {
  assert.equal(
    createCardSetStorage(() => memory()).getItem("card-set", DEFAULT_CARD_SET),
    DEFAULT_CARD_SET
  );
  assert.equal(
    createCardSetStorage(() => memory({ "card-set": "gone" })).getItem(
      "card-set",
      DEFAULT_CARD_SET
    ),
    DEFAULT_CARD_SET
  );
});

test("the choice is written as the plain id and can be removed", () => {
  const store = memory();
  const storage = createCardSetStorage(() => store);
  storage.setItem("card-set", other);
  assert.equal(store.data.get("card-set"), other);
  storage.removeItem("card-set");
  assert.equal(store.data.has("card-set"), false);
});

test("storage that cannot be reached leaves the default and does not throw", () => {
  const broken = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
    removeItem: () => {
      throw new Error("blocked");
    },
  };
  const storage = createCardSetStorage(() => broken);
  assert.equal(storage.getItem("card-set", DEFAULT_CARD_SET), DEFAULT_CARD_SET);
  storage.setItem("card-set", other);
  storage.removeItem("card-set");
  const none = createCardSetStorage(() => undefined);
  assert.equal(none.getItem("card-set", DEFAULT_CARD_SET), DEFAULT_CARD_SET);
});

import { phrase } from "./i18n";

export type CardSetId =
  | "RevK"
  | "RevK_mobile"
  | "notpeter"
  | "digitaldesignlabs_sm"
  | "digitaldesignlabs_xl"
  | "htdebeer"
  | "brescia"
  | "atlasnye"
  | "napoletane";

export type CardSetDefinition = {
  id: CardSetId;
  label: string;
  path?: string;
};

export const CARD_SETS: CardSetDefinition[] = [
  {
    id: "digitaldesignlabs_xl",
    label: phrase("Classic, large"),
    path: "digitaldesignlabs/xl",
  },
  { id: "RevK_mobile", label: phrase("Classic for phones") },
  { id: "RevK", label: phrase("Classic") },
  {
    id: "digitaldesignlabs_sm",
    label: phrase("Classic, compact"),
    path: "digitaldesignlabs/sm",
  },
  { id: "notpeter", label: phrase("Traditional") },
  { id: "htdebeer", label: phrase("Ornate") },
  { id: "atlasnye", label: phrase("Russian") },
  { id: "brescia", label: "Bresciane" },

  { id: "napoletane", label: "Napoletane" },
];

export const DEFAULT_CARD_SET: CardSetId = "digitaldesignlabs_xl";
export const DEFAULT_CARD_BACK = "1B";

export const findCardSetById = (
  id: string | null | undefined
): CardSetDefinition | undefined => CARD_SETS.find((set) => set.id === id);

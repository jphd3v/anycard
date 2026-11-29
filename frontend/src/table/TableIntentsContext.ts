import { createContext, useContext } from "react";
import type { TableIntents } from "./tableIntents";

export const TableIntentsContext = createContext<TableIntents | null>(null);

export function useTableIntents(): TableIntents {
  const intents = useContext(TableIntentsContext);
  if (!intents) throw new Error("useTableIntents needs a TableIntentsContext");
  return intents;
}

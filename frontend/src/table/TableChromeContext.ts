import { createContext, useContext } from "react";
import type { TableChrome } from "./tableChrome";

export const TableChromeContext = createContext<TableChrome | null>(null);

export function useTableChrome(): TableChrome {
  const chrome = useContext(TableChromeContext);
  if (!chrome) throw new Error("useTableChrome needs a TableChromeContext");
  return chrome;
}

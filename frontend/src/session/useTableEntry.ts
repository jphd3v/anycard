import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  createTableEntry,
  type EntryInputs,
  type EntryPorts,
  type TableEntry,
} from "./tableEntry";

/**
 * The app's one table entry. It lives as long as the app; the ports are read
 * fresh on every call, and the entry hears of every render's inputs.
 */
export function useTableEntry(
  ports: EntryPorts,
  inputs: EntryInputs
): { entry: TableEntry; waiting: boolean } {
  const portsRef = useRef(ports);
  useEffect(() => {
    portsRef.current = ports;
  });
  const [entry] = useState(() =>
    createTableEntry({
      playAgainstBots: (...args) => portsRef.current.playAgainstBots(...args),
      openFamilyTable: (...args) => portsRef.current.openFamilyTable(...args),
      joinTable: (...args) => portsRef.current.joinTable(...args),
      cancelStart: () => portsRef.current.cancelStart(),
      firstSeatOf: (rulesId) => portsRef.current.firstSeatOf(rulesId),
      startFirstDeal: (...args) => portsRef.current.startFirstDeal(...args),
      tableFull: () => portsRef.current.tableFull(),
      openFailed: (error) => portsRef.current.openFailed(error),
    })
  );
  useEffect(() => {
    entry.sync(inputs);
  });
  const waiting = useSyncExternalStore(entry.subscribe, entry.waiting);
  return { entry, waiting };
}

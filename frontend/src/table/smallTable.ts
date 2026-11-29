import { useMediaQuery } from "../hooks/useMediaQuery";

// Phones in either orientation: the table is arranged by pile role there,
// because no game's grid layout leaves readable cards at that size.
const SMALL_TABLE_QUERY = "(max-width: 700px), (max-height: 520px)";

/** Whether the table is arranged by pile role rather than the grid layout. */
export function useIsSmallTable(): boolean {
  return useMediaQuery(SMALL_TABLE_QUERY);
}

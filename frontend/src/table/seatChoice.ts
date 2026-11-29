import { createContext } from "react";

/**
 * Moves the viewer to another open seat while the table waits for people;
 * null once the game is dealt, or where nobody can move.
 */
export const SeatChoiceContext = createContext<
  ((seatId: string) => void) | null
>(null);

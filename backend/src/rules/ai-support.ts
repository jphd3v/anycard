// backend/src/rules/ai-support.ts

import type { ClientIntent } from "../../../shared/schemas.js";

/** Optional hooks a game gives the backend bot. */
export interface AiSupport {
  /**
   * A table notice for a bot move that was the seat's only legal candidate.
   * Return a message when the move deserves pointing out (e.g. a forced
   * follow-up the rules require), or null to play it silently. `rulesState`
   * is the seat's view of it.
   */
  announceOnlyMove?(rulesState: unknown, intent: ClientIntent): string | null;
}

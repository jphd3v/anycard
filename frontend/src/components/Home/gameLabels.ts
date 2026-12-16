import type { MyGame, MyGameState } from "../../session/myGames";
import { phrase, t } from "../../i18n";
import { seenAgo } from "./seenAgo";

/** In English; shown through `t`. */
export const STATE_LABEL: Record<MyGameState, string> = {
  "your-turn": phrase("Your turn"),
  "their-turn": phrase("Their turn"),
  waiting: phrase("Waiting"),
  finished: phrase("Finished"),
  unavailable: phrase("Not available now"),
};

export function whereLabel(game: MyGame): string {
  return game.where === "device" ? t("On this device") : t("Online table");
}

export function playedAgo(game: MyGame, now: number): string {
  return seenAgo(new Date(game.lastPlayedAt).toISOString(), now);
}

export function waitingLabel(count: number): string {
  return count === 1
    ? t("Waiting for 1 player")
    : t("Waiting for {n} players", { n: count });
}

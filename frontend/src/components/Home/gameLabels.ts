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

/** Where games are kept, in the order Home lists them; titles in English. */
export const PLACES: ReadonlyArray<{ where: MyGame["where"]; title: string }> =
  [
    { where: "device", title: phrase("On this device") },
    { where: "online", title: phrase("Online") },
  ];

export function playedAgo(game: MyGame, now: number): string {
  return seenAgo(new Date(game.lastPlayedAt).toISOString(), now);
}

export function waitingLabel(count: number): string {
  return count === 1
    ? t("Waiting for 1 player")
    : t("Waiting for {n} players", { n: count });
}

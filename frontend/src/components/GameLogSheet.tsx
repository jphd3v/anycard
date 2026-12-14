import { useEffect, useMemo, useRef } from "react";
import { useAtomValue } from "jotai";
import type { GameLayout } from "../../../shared/schemas";
import { gameLogAtom, gameLogFailedAtom, playerIdAtom } from "../state";
import { useGameLog } from "../session/useGameLog";
import { readableLog, type LogNaming } from "../session/readableLog";
import { gameLogCopyText } from "../session/gameLogText";
import { pileName } from "../table/pileName";
import { Sheet } from "./Home/Sheet";
import { CopyRow, Disclosure } from "./Home/menuControls";
import { SuitText } from "./SuitText";
import { MenuIcons } from "./Home/menuIcons";
import { t } from "../i18n";
import { gameWords } from "../i18n/gameText";
import { usePresentedView } from "../presenter/presented";

const localTime = (iso: string | null | undefined): string | null => {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : null;
};

/**
 * The game so far as a player tells it: who did what, in the table's words.
 * The facts about the game and the full technical log, to copy into a
 * report, are folded away under Details.
 */
export function GameLogSheet({
  gameId,
  gameName,
  seed,
  savedAt,
  restoredAt,
  identityLabel,
  layout,
}: {
  gameId: string;
  gameName: string;
  seed: string;
  savedAt: string | null;
  restoredAt: string | null;
  identityLabel: string;
  layout: GameLayout | null;
}) {
  const log = useGameLog();
  const view = usePresentedView();
  const playerId = useAtomValue(playerIdAtom);
  const entries = useAtomValue(gameLogAtom);
  const failed = useAtomValue(gameLogFailedAtom);

  const naming = useMemo((): LogNaming => {
    const seats = view?.seats ?? [];
    const piles = view?.piles ?? [];
    return {
      seat: (seatId) =>
        gameWords(
          null,
          seats.find((seat) => seat.seatId === seatId)?.name ?? seatId
        ),
      pile: (pileId) => {
        const pile = piles.find((candidate) => candidate.id === pileId);
        return pile
          ? pileName(pile, { layout, seats, viewerSeatId: playerId })
          : t("the table");
      },
      ownerOf: (pileId) =>
        piles.find((pile) => pile.id === pileId)?.ownerId ?? null,
    };
  }, [layout, playerId, view?.piles, view?.seats]);

  const lines = useMemo(() => readableLog(entries, naming), [entries, naming]);

  // The newest line is at the bottom, where the log opens.
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [lines.length]);

  const seatName = playerId ? naming.seat(playerId) : null;
  const startedAt = localTime(
    entries.find((entry) => entry.timestamp)?.timestamp
  );
  const facts: [string, string | null][] = [
    [t("Game"), gameName],
    [t("Game ID"), gameId],
    [t("Seed"), seed],
    [t("Started at"), startedAt],
    [t("Saved at"), localTime(savedAt)],
    [t("Restored at"), localTime(restoredAt)],
    [
      t("Your seat"),
      [seatName, identityLabel].filter(Boolean).join(" · ") || null,
    ],
  ];

  return (
    <Sheet
      title={t("Game log")}
      subtitle={gameName}
      onClose={() => log.close()}
      testId="game-log"
    >
      {failed && entries.length === 0 ? (
        <p className="text-ink-muted">
          {t("The game log could not be loaded. Close it and try again.")}
        </p>
      ) : lines.length === 0 ? (
        <p className="text-ink-muted">
          {t("Nothing has happened in this game yet.")}
        </p>
      ) : (
        <ol className="game-log-lines" data-testid="game-log-lines">
          {lines.map((line, index) => (
            <li
              key={index}
              className={line.milestone ? "is-milestone" : undefined}
            >
              <SuitText text={line.text} />
            </li>
          ))}
        </ol>
      )}
      <div ref={endRef} />
      <Disclosure
        icon={MenuIcons.tools}
        label={t("Details")}
        sub={t("Game ID, seed, times, the full log")}
      >
        {facts.map(([label, value]) =>
          value ? <CopyRow key={label} label={label} value={value} /> : null
        )}
        <CopyRow
          label={t("Game log")}
          value={t("{n} entries", { n: entries.length })}
          copyText={() =>
            gameLogCopyText({
              facts: [
                ["Game", gameName],
                ["Game id", gameId],
                ["Seed", seed],
                ["Started at", startedAt],
                ["Saved at", savedAt],
                ["Restored at", restoredAt],
                ["Seat", playerId],
              ],
              readable: lines.map((line) => line.text),
              entries,
            })
          }
        />
      </Disclosure>
    </Sheet>
  );
}

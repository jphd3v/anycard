import {
  tallyResults,
  type GameResult,
  type Tally,
} from "../../session/gameResults";
import { PLACES } from "./gameLabels";
import { Sheet } from "./Sheet";
import { phrase, t } from "../../i18n";

const COUNTS: ReadonlyArray<{ result: keyof Tally; label: string }> = [
  { result: "win", label: phrase("Won") },
  { result: "loss", label: phrase("Lost") },
  { result: "tie", label: phrase("Tied") },
];

const played = (tally: Tally) => tally.win + tally.loss + tally.tie;

function TallyLine({ tally }: { tally: Tally }) {
  return (
    <span className="tabular-nums text-ink-muted">
      {t("{win} won · {loss} lost · {tie} tied", {
        win: tally.win,
        loss: tally.loss,
        tie: tally.tie,
      })}
    </span>
  );
}

/**
 * How the viewer's finished games went on this browser: all together, on
 * this device and online, and game by game.
 */
export function StatsSheet({
  results,
  nameOf,
  onClose,
}: {
  results: readonly GameResult[];
  nameOf: (rulesId: string) => string;
  onClose: () => void;
}) {
  const tally = tallyResults(results);
  return (
    <Sheet
      title={t("Statistics")}
      subtitle={
        results.length > 0
          ? t("Finished games: {n}", { n: results.length })
          : undefined
      }
      onClose={onClose}
      testId="stats-sheet"
    >
      {results.length === 0 ? (
        <p data-testid="stats-empty" className="text-ink-muted">
          {t(
            "No finished games yet. Your results appear here once a game ends."
          )}
        </p>
      ) : (
        <>
          <dl className="stats-counts" data-testid="stats-counts">
            {COUNTS.map(({ result, label }) => (
              <div key={result} className="stats-count">
                <dt>{t(label)}</dt>
                <dd data-testid={`stats-count:${result}`}>
                  {tally.all[result]}
                </dd>
              </div>
            ))}
          </dl>

          <section className="flex flex-col gap-1">
            {PLACES.map(({ where, title }) =>
              played(tally[where]) > 0 ? (
                <p
                  key={where}
                  data-testid={`stats-place:${where}`}
                  className="flex flex-wrap justify-between gap-x-3"
                >
                  <span className="font-semibold text-ink">{t(title)}</span>
                  <TallyLine tally={tally[where]} />
                </p>
              ) : null
            )}
          </section>

          <section aria-labelledby="stats-by-game" className="flex flex-col">
            <h3
              id="stats-by-game"
              className="mb-2 text-[1rem] font-semibold text-ink"
            >
              {t("By game")}
            </h3>
            <ul className="menu-group">
              {[...tally.byGame].map(([rulesId, game]) => (
                <li
                  key={rulesId}
                  data-testid={`stats-game:${rulesId}`}
                  className="flex min-h-12 flex-wrap items-center justify-between gap-x-3 px-4 py-2"
                >
                  <span className="text-ink">{nameOf(rulesId)}</span>
                  <TallyLine tally={game} />
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </Sheet>
  );
}

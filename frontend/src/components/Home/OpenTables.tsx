import type { OpenTable } from "../../../../shared/schemas";
import { language, t } from "../../i18n";

/**
 * Tables in the family with a free seat, each with a way to sit down. With
 * none there is nothing to show.
 */
export function OpenTables({
  tables,
  onJoin,
}: {
  tables: OpenTable[];
  onJoin: (table: OpenTable) => void;
}) {
  if (tables.length === 0) return null;
  return (
    <section
      aria-labelledby="open-tables"
      data-testid="open-tables"
      className="flex flex-col gap-2.5"
    >
      <h3 id="open-tables" className="menu-label">
        {t("Open tables")}
      </h3>
      <ul className="flex flex-col gap-2">
        {tables.map((table) => {
          const here = table.seats.flatMap((seat) =>
            seat.holder ? [seat.holder] : []
          );
          const free = table.seats.filter(
            (seat) => !seat.holder && !seat.isBot
          ).length;
          const names = new Intl.ListFormat(language(), {
            type: "conjunction",
          }).format(here);
          return (
            <li
              key={table.gameId}
              className="menu-card flex items-center gap-3 px-4 py-2.5"
            >
              <span className="flex min-w-0 flex-1 flex-col [overflow-wrap:anywhere]">
                <span className="font-serif-display text-[1.125rem] text-ink">
                  {table.gameName}
                </span>
                <span className="text-[0.875rem] text-ink-muted">
                  {free === 1
                    ? t("{names} waiting · 1 seat open", { names })
                    : t("{names} waiting · {n} seats open", { names, n: free })}
                </span>
              </span>
              <button
                type="button"
                data-testid={`join-table:${table.gameId}`}
                onClick={() => onJoin(table)}
                aria-label={t("Join {game} with {names}", {
                  game: table.gameName,
                  names,
                })}
                className="menu-button-gold !min-h-11 !w-auto shrink-0 px-5"
              >
                {t("Join")}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

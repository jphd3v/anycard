import type { FamilyPerson } from "../../../../shared/schemas";
import { seenAgoShort } from "./seenAgo";
import { t } from "../../i18n";

const MAX_SEEN_RECENTLY = 4;

/** Who in the family is online now, and who was here lately, in one row. */
export function FamilyAround({
  people,
  myUserId,
  now,
}: {
  people: FamilyPerson[];
  myUserId: string | null;
  now: number;
}) {
  const others = people.filter((person) => person.id !== myUserId);
  const online = others.filter((person) => person.online);
  const recent = others
    .filter((person) => !person.online && person.lastSeenAt)
    .sort((a, b) => Date.parse(b.lastSeenAt!) - Date.parse(a.lastSeenAt!))
    .slice(0, MAX_SEEN_RECENTLY);
  const shown = [...online, ...recent];

  return (
    <section aria-labelledby="family-around" className="flex flex-col gap-2.5">
      <h3 id="family-around" className="menu-label">
        {t("Around now")}
      </h3>
      {shown.length === 0 ? (
        <p className="text-[0.875rem] text-ink-muted">
          {t("No one else in the family has been here lately.")}
        </p>
      ) : (
        <ul className="flex gap-2 overflow-x-auto pb-1">
          {shown.map((person) => (
            <li
              key={person.id}
              data-testid={
                person.online ? `family-online:${person.name}` : undefined
              }
              className="flex w-20 shrink-0 flex-col items-center gap-1 text-center leading-tight [overflow-wrap:anywhere]"
            >
              <span className="relative grid h-12 w-12 place-items-center rounded-full border border-[var(--menu-line)] bg-[var(--menu-card)] text-[1rem] font-semibold text-ink">
                {person.name.slice(0, 1).toUpperCase()}
                {person.online && (
                  <span
                    aria-hidden
                    className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-surface-1 bg-success"
                  />
                )}
              </span>
              <span className="w-full text-[0.875rem] text-ink">
                {person.name}
              </span>
              <span className="w-full text-[0.8125rem] text-ink-muted">
                {person.online
                  ? t("Online")
                  : seenAgoShort(person.lastSeenAt!, now)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

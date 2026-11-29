import { language, t } from "../../i18n";

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["day", 24 * 60 * 60 * 1000],
  ["hour", 60 * 60 * 1000],
  ["minute", 60 * 1000],
];

/** "5 minutes ago", "yesterday": when a member was last seen, from `now`. */
export function seenAgo(lastSeenAt: string, now: number): string {
  const elapsed = Math.max(0, now - Date.parse(lastSeenAt));
  for (const [unit, size] of UNITS) {
    if (elapsed >= size)
      return new Intl.RelativeTimeFormat(language(), {
        numeric: "auto",
      }).format(-Math.floor(elapsed / size), unit);
  }
  return t("just now");
}

const SHORT_UNITS: [string, number][] = [
  ["week", 7 * 24 * 60 * 60 * 1000],
  ...UNITS,
];

/** "5m", "3h", "6d", "2w" (Finnish "6pv"): how long ago, for a narrow label. */
export function seenAgoShort(lastSeenAt: string, now: number): string {
  const elapsed = Math.max(0, now - Date.parse(lastSeenAt));
  for (const [unit, size] of SHORT_UNITS) {
    if (elapsed >= size)
      return new Intl.NumberFormat(language(), {
        style: "unit",
        unit,
        unitDisplay: "narrow",
      }).format(Math.floor(elapsed / size));
  }
  return t("now");
}

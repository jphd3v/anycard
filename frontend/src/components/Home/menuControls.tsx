import { useId, useState, type ReactNode } from "react";
import { MenuIcons } from "./menuIcons";
import { t } from "../../i18n";

/**
 * The controls every menu sheet is built from, so Settings, the in-game
 * menu and its advanced options look and behave alike: titled sections,
 * grouped cards of rows, rows that lead somewhere, switches, values to copy
 * and a section that opens in place.
 */

const chevron = (
  <svg viewBox="0 0 24 24" className="menu-icon" aria-hidden="true">
    <path d="m9 6 6 6-6 6" />
  </svg>
);

/** A titled part of a sheet. */
export function MenuSection({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="menu-label">{label}</h3>
      {children}
    </section>
  );
}

/** Rows grouped on one card, divided by hairlines. */
export function MenuGroup({ children }: { children: ReactNode }) {
  return <div className="menu-group">{children}</div>;
}

/** A row's title, which names it, and its line under, which describes it. */
function RowText({
  title,
  sub,
  subId,
}: {
  title: ReactNode;
  sub?: ReactNode;
  subId?: string;
}) {
  return (
    <span className="menu-row-text">
      <span className="menu-row-title">{title}</span>
      {sub && (
        <span className="menu-row-sub" id={subId}>
          {sub}
        </span>
      )}
    </span>
  );
}

/** A row that leads somewhere or does something, with a chevron. */
export function MenuRow({
  icon,
  title,
  sub,
  onClick,
  testId,
}: {
  icon?: ReactNode;
  title: string;
  sub?: string;
  onClick: () => void;
  testId?: string;
}) {
  const subId = useId();
  return (
    <button
      type="button"
      className="menu-row"
      onClick={onClick}
      data-testid={testId}
      aria-label={title}
      aria-describedby={sub ? subId : undefined}
    >
      {icon && <span className="menu-row-icon">{icon}</span>}
      <RowText title={title} sub={sub} subId={subId} />
      {chevron}
    </button>
  );
}

/** A setting that is on or off. */
export function SwitchRow({
  icon,
  label,
  sub,
  checked,
  onChange,
}: {
  icon?: ReactNode;
  label: string;
  sub?: string;
  checked: boolean;
  onChange: () => void;
}) {
  const subId = useId();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-describedby={sub ? subId : undefined}
      onClick={onChange}
      className="menu-row"
    >
      {icon && <span className="menu-row-icon">{icon}</span>}
      <RowText title={label} sub={sub} subId={subId} />
      <span aria-hidden className="settings-switch" />
    </button>
  );
}

/**
 * A value to read or copy, such as a game's id. `multiline` shows long
 * technical text, such as an error's stack, in a box that scrolls; `copyText`
 * copies something fuller than the shown value, such as a whole log.
 */
export function CopyRow({
  icon,
  label,
  value,
  multiline = false,
  copyText,
}: {
  icon?: ReactNode;
  label: string;
  value: string;
  multiline?: boolean;
  copyText?: () => string | Promise<string>;
}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(copyText ? await copyText() : value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch (err) {
      console.error("Failed to copy", err);
    }
  };
  return (
    <div className="menu-row">
      {icon && <span className="menu-row-icon">{icon}</span>}
      <RowText
        title={label}
        sub={
          multiline ? (
            <span
              className="menu-row-value is-multiline"
              data-testid={`menu-value:${label}`}
            >
              {value}
            </span>
          ) : (
            <span
              className="menu-row-value"
              data-testid={`menu-value:${label}`}
            >
              {value}
            </span>
          )
        }
      />
      <button
        type="button"
        className="menu-pill-button"
        data-done={copied || undefined}
        aria-label={t("Copy {label}", { label })}
        onClick={() => void copy()}
      >
        {copied ? MenuIcons.check : MenuIcons.copy}
        {copied ? t("Copied") : t("Copy")}
      </button>
    </div>
  );
}

/** A row that opens to show more in place, such as advanced options. */
export function Disclosure({
  icon,
  label,
  sub,
  children,
}: {
  icon?: ReactNode;
  label: string;
  sub?: string;
  children: ReactNode;
}) {
  return (
    <details className="menu-group menu-disclosure">
      <summary className="menu-row">
        {icon && <span className="menu-row-icon">{icon}</span>}
        <RowText title={label} sub={sub} />
        <svg viewBox="0 0 24 24" className="menu-icon" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </summary>
      <div className="menu-disclosure-body">{children}</div>
    </details>
  );
}

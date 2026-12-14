import type { ReactNode } from "react";
import { Sheet } from "./Home/Sheet";
import { Disclosure } from "./Home/menuControls";
import { t } from "../i18n";

type MessageButton = { label: string; onClick: () => void; testId?: string };

/**
 * What the app says when something stops play: a title, one plain sentence,
 * one way on and perhaps a second, and technical detail folded away under
 * Details for anyone reporting a problem. Escape and Android Back do what
 * `onDismiss` says, the primary action unless told otherwise.
 */
export function SystemMessage({
  title,
  text,
  primary,
  secondary,
  details,
  onDismiss,
  testId,
}: {
  title: string;
  text: string;
  primary: MessageButton;
  secondary?: MessageButton;
  /** Rows to copy, such as ids and the raw error. */
  details?: ReactNode;
  onDismiss?: () => void;
  testId?: string;
}) {
  return (
    <Sheet
      title={title}
      centered
      compact
      closeButton={false}
      onClose={onDismiss ?? primary.onClick}
      testId={testId}
    >
      <p className="text-[0.96875rem] leading-relaxed text-ink">{text}</p>
      <div className="flex flex-col gap-2">
        <button
          type="button"
          className="menu-button-gold w-full"
          data-testid={primary.testId}
          onClick={primary.onClick}
        >
          {primary.label}
        </button>
        {secondary && (
          <button
            type="button"
            className="button-base button-secondary min-h-[3.125rem] w-full rounded-[0.875rem] text-[1rem] font-semibold"
            data-testid={secondary.testId}
            onClick={secondary.onClick}
          >
            {secondary.label}
          </button>
        )}
      </div>
      {details && <Disclosure label={t("Details")}>{details}</Disclosure>}
    </Sheet>
  );
}

import { phrase, t } from "../i18n";

/** In English; shown through `t`. */
export const INVALID_EMAIL_MESSAGE = phrase(
  "Please enter a valid email address"
);
export const INVALID_API_KEY_MESSAGE = phrase("Invalid API key");
export const INVALID_CODE_MESSAGE = phrase(
  "That code didn't work. Check the latest email, or send a new code."
);

export function formatCodeSentMessage(email: string): string {
  return t("We sent a 6-digit code to {email}.", { email });
}

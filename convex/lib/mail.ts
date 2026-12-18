/**
 * Sign-in code email through Brevo's HTTP API (a plain `fetch`, so it runs in
 * Convex's default runtime). The text is in all four languages the app
 * speaks because the provider is not told the reader's language.
 */

const BREVO_URL = "https://api.brevo.com/v3/smtp/email";

/** Addresses on this domain are never emailed; their codes go to `testInbox`. */
export const TEST_EMAIL_DOMAIN = "@anycard.test";

export function isTestAddress(email: string): boolean {
  return email.toLowerCase().endsWith(TEST_EMAIL_DOMAIN);
}

export function codeEmail(code: string): { subject: string; text: string } {
  return {
    subject: `AnyCard: ${code}`,
    text: [
      `Kirjautumiskoodisi on ${code}. Se on voimassa 10 minuuttia.`,
      `Your sign-in code is ${code}. It is valid for 10 minutes.`,
      `Tu código de acceso es ${code}. Es válido durante 10 minutos.`,
      `Il tuo codice di accesso è ${code}. È valido per 10 minuti.`,
    ].join("\n\n"),
  };
}

export async function sendCodeEmail(to: string, code: string): Promise<void> {
  const apiKey = process.env.BREVO_API_KEY;
  const sender = process.env.BREVO_SENDER;
  if (!apiKey || !sender) throw new Error("Email sending isn't set up");
  const { subject, text } = codeEmail(code);
  const response = await fetch(BREVO_URL, {
    method: "POST",
    headers: {
      "api-key": apiKey,
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({
      sender: { email: sender, name: "AnyCard" },
      to: [{ email: to }],
      subject,
      textContent: text,
    }),
  });
  if (!response.ok) {
    throw new Error(`Couldn't send the code (${response.status})`);
  }
}

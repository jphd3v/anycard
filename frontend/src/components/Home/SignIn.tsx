import { useState } from "react";
import { t } from "../../i18n";

export type SignInProps = {
  identityWarning?: string | null;
  identityMode: "guest" | "user";
  identityLabel: string;
  isIdentityAvailable: boolean;
  authEmail: string;
  authBusy: boolean;
  authMessage?: string | null;
  authMessageTone?: "error" | "success" | "neutral";
  onAuthEmailChange: (value: string) => void;
  /** The address a sign-in code went to, while the code is awaited. */
  codeSentTo: string | null;
  onSendCode: () => void;
  onVerifyCode: (code: string) => void;
  onChangeEmail: () => void;
  onSignOut: () => void;
  /** Signed in, but not yet in the family that plays here. */
  familyNeeded: boolean;
  /** Resolves to the problem to show, or null once joined. */
  onJoinFamily: (code: string, name: string) => Promise<string | null>;
};

/**
 * Who this browser plays as: the email-code sign-in, then the family code
 * once, or who is signed in with the way to sign out.
 */
export function SignIn({
  identityWarning,
  identityMode,
  identityLabel,
  isIdentityAvailable,
  authEmail,
  authBusy,
  authMessage,
  authMessageTone = "neutral",
  onAuthEmailChange,
  codeSentTo,
  onSendCode,
  onVerifyCode,
  onChangeEmail,
  onSignOut,
  familyNeeded,
  onJoinFamily,
}: SignInProps) {
  const [code, setCode] = useState("");
  const [familyCode, setFamilyCode] = useState("");
  const [familyName, setFamilyName] = useState("");
  const [familyError, setFamilyError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
  // Split around the address, so it stays bold in every language.
  const signedInAs = t("Signed in as {email}").split("{email}");
  return (
    <div className="flex flex-col gap-4 [overflow-wrap:anywhere]">
      {identityWarning && (
        <p className="rounded-lg border border-warning/40 bg-warning-surface px-3 py-2 text-warning-ink">
          {identityWarning}
        </p>
      )}

      {identityMode === "user" ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="min-w-0 flex-1 basis-52 text-ink">
              {signedInAs[0]}
              <span className="font-semibold">{identityLabel}</span>
              {signedInAs[1]}
            </span>
            <button
              type="button"
              onClick={onSignOut}
              disabled={authBusy}
              className="button-base button-secondary min-h-11 px-4 text-[0.9375rem]"
            >
              {t("Sign out")}
            </button>
          </div>
          {familyNeeded && (
            <form
              className="flex flex-col gap-3 border-t border-[var(--menu-line)] pt-3"
              onSubmit={(event) => {
                event.preventDefault();
                setJoining(true);
                void onJoinFamily(familyCode, familyName).then((problem) => {
                  setFamilyError(problem);
                  setJoining(false);
                });
              }}
            >
              <p className="text-ink-muted">
                {t(
                  "Once only: the family code, from whoever set up AnyCard for your family, and your name at the table."
                )}
              </p>
              <label htmlFor="family-code" className="text-ink-muted">
                {t("Family code")}
              </label>
              <input
                id="family-code"
                value={familyCode}
                onChange={(event) => setFamilyCode(event.target.value)}
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                className="menu-input"
              />
              <label htmlFor="family-name" className="text-ink-muted">
                {t("Your name at the table")}
              </label>
              <input
                id="family-name"
                value={familyName}
                onChange={(event) => setFamilyName(event.target.value)}
                maxLength={24}
                className="menu-input"
              />
              <button
                type="submit"
                disabled={joining}
                className="menu-button-gold"
              >
                {t("Join the family")}
              </button>
              {familyError && (
                <p role="alert" className="text-error-ink">
                  {familyError}
                </p>
              )}
            </form>
          )}
        </div>
      ) : !isIdentityAvailable ? (
        <p className="text-ink-muted">
          {t(
            "Sign-in is not available here. Games against bots work without it."
          )}
        </p>
      ) : codeSentTo ? (
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            onVerifyCode(code);
          }}
        >
          <label htmlFor="account-code" className="text-ink-muted">
            {t("Code from the email to {email}", { email: codeSentTo })}
          </label>
          <div className="flex flex-col gap-3">
            <input
              id="account-code"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="123456"
              className="menu-input text-center font-mono tracking-[0.4em]"
            />
            <button
              type="submit"
              disabled={authBusy}
              className="menu-button-gold"
            >
              {t("Sign in")}
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              setCode("");
              onChangeEmail();
            }}
            className="min-h-11 text-[0.9375rem] text-primary underline-offset-4 hover:underline"
          >
            {t("Use a different email")}
          </button>
        </form>
      ) : (
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            onSendCode();
          }}
        >
          <label htmlFor="account-email" className="text-ink-muted">
            {t(
              "Sign in to play with your family. Games against bots work without it."
            )}
          </label>
          <div className="flex flex-col gap-3">
            <input
              id="account-email"
              type="email"
              autoComplete="email"
              value={authEmail}
              onChange={(event) => onAuthEmailChange(event.target.value)}
              placeholder={t("you@example.com")}
              className="menu-input"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
            />
            <button
              type="submit"
              disabled={authBusy}
              className="menu-button-gold"
            >
              {t("Email me a code")}
            </button>
          </div>
        </form>
      )}

      {authMessage && (
        <p
          role="status"
          className={`rounded-lg px-3 py-2 ${
            authMessageTone === "error"
              ? "text-error-ink bg-error-surface"
              : authMessageTone === "success"
                ? "text-success-ink bg-success-surface"
                : "text-primary bg-primary/5"
          }`}
        >
          {authMessage}
        </p>
      )}
    </div>
  );
}

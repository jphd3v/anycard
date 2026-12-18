import type { ClientIdentityState } from "../auth/identity";
import {
  formatCodeSentMessage,
  INVALID_API_KEY_MESSAGE,
  INVALID_CODE_MESSAGE,
  INVALID_EMAIL_MESSAGE,
} from "../auth/messages";
import { t } from "../i18n";

/**
 * Who this browser plays as: a guest, or a signed-in account. Signing in with
 * a code sent by email and signing out go through here, and so does the message the
 * sign-in form shows. The account provider (Convex Auth in the browser, a fake
 * in tests) sits behind `IdentityPort`.
 */

export type IdentityPort = {
  /** Sign-in is configured in this build. */
  isAvailable(): boolean;
  guestId(): string;
  subscribe(listener: (identity: ClientIdentityState) => void): () => void;
  sendEmailCode(email: string): Promise<void>;
  verifyEmailCode(email: string, code: string): Promise<void>;
  signOut(): Promise<void>;
};

export type AuthMessageTone = "error" | "success" | "neutral";

export type IdentityState = {
  identity: ClientIdentityState;
  /** What the sign-in form tells the player, if anything. */
  message: string | null;
  tone: AuthMessageTone;
  busy: boolean;
  /** The address a sign-in code went to, while the form waits for it. */
  codeSentTo: string | null;
};

/** How the player appears: signed in only when the server accepts accounts. */
export function describeIdentity(
  identity: ClientIdentityState,
  signInEnabled: boolean
): { mode: "guest" | "user"; label: string } {
  const mode = signInEnabled ? identity.mode : "guest";
  return {
    mode,
    label:
      mode === "user"
        ? (identity.email ?? "signed-in-user")
        : `guest-${identity.guestId.slice(-6)}`,
  };
}

function signInErrorMessage(error: unknown): string {
  const raw =
    error instanceof Error ? error.message : t("Couldn't send the code");
  const lower = raw.toLowerCase();
  if (lower.includes("invalid format")) return t(INVALID_EMAIL_MESSAGE);
  if (lower.includes("api key")) return t(INVALID_API_KEY_MESSAGE);
  return raw;
}

export function createIdentitySession(port: IdentityPort) {
  let state: IdentityState = {
    identity: {
      mode: "guest",
      guestId: port.guestId(),
      userId: null,
      email: null,
    },
    message: null,
    tone: "neutral",
    busy: false,
    codeSentTo: null,
  };
  const listeners = new Set<() => void>();
  const commit = (patch: Partial<IdentityState>) => {
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener());
  };
  const say = (message: string | null, tone: AuthMessageTone = "neutral") =>
    commit({ message, tone });

  return {
    getState: (): IdentityState => state,

    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    /** Follows the account provider; returns the detach. */
    attach(): () => void {
      return port.subscribe((identity) => {
        commit(
          identity.mode === "user"
            ? { identity, message: null, tone: "neutral", codeSentTo: null }
            : { identity }
        );
      });
    },

    /** `serverEnabled`: the server accepts signed-in players. */
    async sendCode(emailInput: string, serverEnabled: boolean) {
      if (!serverEnabled || !port.isAvailable()) {
        say(
          t(
            "Sign-in isn't available on this server. Games against bots work without it."
          ),
          "error"
        );
        return;
      }
      const email = emailInput.trim().toLowerCase();
      if (!email) {
        say(t("Enter an email address first."), "error");
        return;
      }

      commit({ busy: true, message: null, tone: "neutral" });
      try {
        await port.sendEmailCode(email);
        commit({ codeSentTo: email });
        say(formatCodeSentMessage(email), "success");
      } catch (error) {
        say(signInErrorMessage(error), "error");
      } finally {
        commit({ busy: false });
      }
    },

    /** Signs in with the code from the email; spaces are ignored. */
    async verifyCode(codeInput: string) {
      const email = state.codeSentTo;
      if (!email) return;
      const code = codeInput.replace(/\s+/g, "");
      if (!code) {
        say(t("Enter the code from the email."), "error");
        return;
      }
      commit({ busy: true, message: null, tone: "neutral" });
      try {
        await port.verifyEmailCode(email, code);
      } catch {
        say(t(INVALID_CODE_MESSAGE), "error");
      } finally {
        commit({ busy: false });
      }
    },

    /** Back to the address field, to send a code somewhere else. */
    changeEmail() {
      commit({ codeSentTo: null, message: null, tone: "neutral" });
    },

    /** Returns the failure message, or null when signed out. */
    async signOut(): Promise<string | null> {
      commit({ busy: true, message: null, tone: "neutral" });
      try {
        await port.signOut();
        say(t("Signed out. You can still play against bots."), "success");
        return null;
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : t("Could not sign out. Please try again.");
        say(message, "error");
        return message;
      } finally {
        commit({ busy: false });
      }
    },
  };
}

export type IdentitySession = ReturnType<typeof createIdentitySession>;

import { useCallback, useState } from "react";
import { isSupabaseIdentityEnabledOnClient } from "../auth/supabase-identity";
import { t } from "../i18n";
import type { StatusMessage } from "../state";
import type { Account } from "./AccountContext";
import {
  describeIdentity,
  type IdentitySession,
  type IdentityState,
} from "./identitySession";
import type { useFamilyStatus } from "./useFamilyStatus";

/**
 * Builds the app's `Account` from the identity session, the family status and
 * what the lobby says of sign-in: the email being typed, the code and
 * sign-out actions, and the profile name.
 */
export function useAccountValue(inputs: {
  identity: IdentityState;
  identitySession: IdentitySession;
  family: ReturnType<typeof useFamilyStatus>;
  identityWarning: string | null | undefined;
  /** The server accepts accounts. */
  serverIdentityEnabled: boolean;
  showStatus: (message: Omit<StatusMessage, "id">) => void;
}): Account {
  const {
    identity,
    identitySession,
    family,
    identityWarning,
    serverIdentityEnabled,
    showStatus,
  } = inputs;
  const [authEmail, setAuthEmail] = useState("");

  const isIdentityAvailable =
    isSupabaseIdentityEnabledOnClient() && serverIdentityEnabled;
  const { mode, label } = describeIdentity(
    identity.identity,
    isIdentityAvailable
  );

  const sendCode = useCallback(
    () => identitySession.sendCode(authEmail, serverIdentityEnabled),
    [authEmail, identitySession, serverIdentityEnabled]
  );
  const signOut = useCallback(async () => {
    const failure = await identitySession.signOut();
    showStatus(
      failure
        ? { tone: "error", message: failure, source: "app" }
        : { tone: "neutral", message: t("Signed out"), source: "app" }
    );
  }, [identitySession, showStatus]);

  return {
    identityWarning,
    identityMode: mode,
    identityLabel: label,
    isIdentityAvailable,
    authEmail,
    authBusy: identity.busy,
    authMessage: identity.message,
    authMessageTone: identity.tone,
    onAuthEmailChange: setAuthEmail,
    codeSentTo: identity.codeSentTo,
    onSendCode: () => void sendCode(),
    onVerifyCode: (code) => void identitySession.verifyCode(code),
    onChangeEmail: () => identitySession.changeEmail(),
    familyNeeded: family.status.required && !family.status.member,
    onJoinFamily: family.join,
    onSignOut: () => void signOut(),
    profileName:
      family.people.find((person) => person.id === identity.identity.userId)
        ?.name ?? null,
  };
}

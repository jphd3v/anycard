import { useEffect, useMemo, useSyncExternalStore } from "react";
import {
  getGuestId,
  isSupabaseIdentityEnabledOnClient,
  sendEmailCode,
  signOutSupabaseIdentity,
  subscribeClientIdentity,
  verifyEmailCode,
} from "../auth/supabase-identity";
import {
  createIdentitySession,
  type IdentitySession,
  type IdentityState,
} from "./identitySession";

/** The identity session bound to Supabase, mounted once for the app. */
export function useIdentitySession(): {
  session: IdentitySession;
  state: IdentityState;
} {
  const session = useMemo(
    () =>
      createIdentitySession({
        isAvailable: isSupabaseIdentityEnabledOnClient,
        guestId: getGuestId,
        subscribe: subscribeClientIdentity,
        sendEmailCode,
        verifyEmailCode,
        signOut: signOutSupabaseIdentity,
      }),
    []
  );
  useEffect(() => session.attach(), [session]);
  const state = useSyncExternalStore(session.subscribe, session.getState);
  return { session, state };
}

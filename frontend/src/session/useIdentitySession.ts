import { useEffect, useMemo, useSyncExternalStore } from "react";
import { convexIdentity } from "../auth/convex-identity";
import {
  createIdentitySession,
  type IdentitySession,
  type IdentityState,
} from "./identitySession";

/** The identity session bound to Convex Auth, mounted once for the app. */
export function useIdentitySession(): {
  session: IdentitySession;
  state: IdentityState;
} {
  const session = useMemo(() => createIdentitySession(convexIdentity), []);
  useEffect(() => session.attach(), [session]);
  const state = useSyncExternalStore(session.subscribe, session.getState);
  return { session, state };
}

import { useEffect, type ReactNode } from "react";
import { ConvexAuthProvider, useAuthActions } from "@convex-dev/auth/react";
import { useConvexAuth, useQuery, type ConvexReactClient } from "convex/react";
import { convexClient } from "../connection/connection";
import { convexApi } from "../connection/convexApi";
import { onlineAuth } from "../connection/onlineAuth";
import { authBridge } from "./convex-identity";

function AuthBridge({ client }: { client: ConvexReactClient }) {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const authActions = useAuthActions();
  const userId = useQuery(convexApi.family.me, isAuthenticated ? {} : "skip");

  useEffect(() => {
    if (userId !== undefined) authBridge.setUserId(userId);
  }, [userId]);

  useEffect(() => {
    authBridge.setActions(authActions);
  }, [authActions]);

  useEffect(() => {
    if (isLoading) {
      onlineAuth.set(false);
      return;
    }
    authBridge.setSignedIn(isAuthenticated);
    if (isAuthenticated) onlineAuth.set(true);
  }, [isLoading, isAuthenticated]);

  // Where the deployment lets anyone in without an address (development and
  // tests), sign in that way at once, as a server with sign-in off did.
  useEffect(() => {
    if (isLoading || isAuthenticated) return;
    let cancelled = false;
    client
      .query(convexApi.family.config, {})
      .then(({ anonymousSignIn }) => {
        if (cancelled) return;
        if (!anonymousSignIn) {
          onlineAuth.set(true);
          return;
        }
        return authActions.signIn("anonymous");
      })
      .catch((error: unknown) => {
        console.warn("[Identity] Couldn't sign in without an address", error);
      });
    return () => {
      cancelled = true;
    };
  }, [client, authActions, isLoading, isAuthenticated]);

  return null;
}

/** Holds the sign-in session for the app's online play, if it has any. */
export function OnlineAuthProvider({ children }: { children: ReactNode }) {
  if (!convexClient) return <>{children}</>;
  return (
    <ConvexAuthProvider client={convexClient}>
      <AuthBridge client={convexClient} />
      {children}
    </ConvexAuthProvider>
  );
}

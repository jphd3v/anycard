import { convexAuth } from "@convex-dev/auth/server";
import { Anonymous } from "@convex-dev/auth/providers/Anonymous";

/**
 * Sign-in without an address is for development and test deployments only:
 * the deployment turns it on with `ANYCARD_ANONYMOUS_SIGNIN=1`.
 */
export const anonymousSignIn = process.env.ANYCARD_ANONYMOUS_SIGNIN === "1";

export const { auth, signIn, signOut, store, isAuthenticated } = convexAuth({
  providers: anonymousSignIn ? [Anonymous] : [],
});

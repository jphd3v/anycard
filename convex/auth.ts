import { convexAuth } from "@convex-dev/auth/server";
import { Anonymous } from "@convex-dev/auth/providers/Anonymous";
import type { GenericActionCtx, GenericDataModel } from "convex/server";
import { Email } from "@convex-dev/auth/providers/Email";
import { internal } from "./_generated/api";
import { isTestAddress, sendCodeEmail } from "./lib/mail";

/**
 * Sign-in without an address is for development and test deployments only:
 * the deployment turns it on with `ANYCARD_ANONYMOUS_SIGNIN=1`.
 */
export const anonymousSignIn = process.env.ANYCARD_ANONYMOUS_SIGNIN === "1";

const CODE_MAX_AGE_SECONDS = 10 * 60;

/** A six-digit code, drawn without modulo bias. */
async function newCode(): Promise<string> {
  const limit = 4_294_000_000 - (4_294_000_000 % 1_000_000);
  const draw = new Uint32Array(1);
  do crypto.getRandomValues(draw);
  while (draw[0] >= limit);
  return String(draw[0] % 1_000_000).padStart(6, "0");
}

type SendParams = { identifier: string; token: string };

const emailCode = Email({
  id: "email-code",
  maxAge: CODE_MAX_AGE_SECONDS,
  generateVerificationToken: newCode,
  normalizeIdentifier: (email) => email.trim().toLowerCase(),
  // Convex Auth passes the action context as a second argument at runtime,
  // but its Email type doesn't declare it.
  sendVerificationRequest: (async (
    { identifier, token }: SendParams,
    ctx: GenericActionCtx<GenericDataModel>
  ) => {
    if (isTestAddress(identifier)) {
      await ctx.runMutation(internal.testInbox.put, {
        email: identifier,
        code: token,
      });
      return;
    }
    await sendCodeEmail(identifier, token);
  }) as (params: SendParams) => Promise<void>,
});

export const { auth, signIn, signOut, store, isAuthenticated } = convexAuth({
  providers: anonymousSignIn ? [emailCode, Anonymous] : [emailCode],
});

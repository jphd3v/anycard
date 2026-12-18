import type { useAuthActions } from "@convex-dev/auth/react";
import type { ClientIdentityState } from "./identity";
import type { IdentityPort } from "../session/identitySession";
import { convexClient } from "../connection/connection";

/**
 * Sign-in through Convex Auth, as the identity session sees it. The React
 * provider (`OnlineAuthProvider.tsx`) holds the session and hands the token
 * to the Convex client; its bridge passes the state and actions here.
 */

const GUEST_ID_STORAGE_KEY = "guest-id";
const SIGNED_IN_EMAIL_KEY = "signed-in-email";
/** The backend's email-code provider. */
const EMAIL_PROVIDER = "email-code";

export type AuthActions = ReturnType<typeof useAuthActions>;

let actions: AuthActions | null = null;
let signedIn = false;
let userId: string | null = null;
const listeners = new Set<() => void>();

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function ensureGuestId(): string {
  const store = storage();
  const existing = store?.getItem(GUEST_ID_STORAGE_KEY);
  if (existing && existing.trim().length >= 8) return existing;
  const guestId = `guest_${crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`;
  store?.setItem(GUEST_ID_STORAGE_KEY, guestId);
  return guestId;
}

function identityNow(): ClientIdentityState {
  return {
    mode: signedIn ? "user" : "guest",
    guestId: ensureGuestId(),
    userId: signedIn ? userId : null,
    email: signedIn ? (storage()?.getItem(SIGNED_IN_EMAIL_KEY) ?? null) : null,
  };
}

/** Called by the provider's bridge as the sign-in state changes. */
export const authBridge = {
  setActions(next: AuthActions): void {
    actions = next;
  },
  setSignedIn(next: boolean): void {
    signedIn = next;
    listeners.forEach((listener) => listener());
  },
  setUserId(next: string | null): void {
    if (next === userId) return;
    userId = next;
    listeners.forEach((listener) => listener());
  },
};

function requireActions(): AuthActions {
  if (!actions) throw new Error("Sign-in isn't ready yet. Try again.");
  return actions;
}

export const convexIdentity: IdentityPort = {
  isAvailable: () => convexClient !== null,
  guestId: ensureGuestId,
  subscribe(listener) {
    const emit = () => listener(identityNow());
    listeners.add(emit);
    emit();
    return () => {
      listeners.delete(emit);
    };
  },
  async sendEmailCode(email) {
    await requireActions().signIn(EMAIL_PROVIDER, { email });
  },
  async verifyEmailCode(email, code) {
    const result = await requireActions().signIn(EMAIL_PROVIDER, {
      email,
      code,
    });
    if (!result.signingIn) throw new Error("Invalid code");
    storage()?.setItem(SIGNED_IN_EMAIL_KEY, email);
  },
  async signOut() {
    await requireActions().signOut();
    storage()?.removeItem(SIGNED_IN_EMAIL_KEY);
  },
};

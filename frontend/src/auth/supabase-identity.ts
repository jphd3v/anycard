import {
  createClient,
  type Session,
  type SupabaseClient,
} from "@supabase/supabase-js";
import type { ClientIdentityState } from "./identity";

export type { ClientIdentityState };

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim();
const supabasePublicKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim();
const GUEST_ID_STORAGE_KEY = "guest-id";

let supabaseClient: SupabaseClient | null = null;
let pendingAccessToken: Promise<string | null> | null = null;
let tokenRefreshInitialized = false;

function randomId(len: number): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  let output = "";
  for (let i = 0; i < len; i += 1) {
    output += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return output;
}

function ensureGuestId(): string {
  if (typeof window === "undefined") {
    return `guest_${randomId(12)}`;
  }

  const existing = window.localStorage.getItem(GUEST_ID_STORAGE_KEY);
  if (existing && existing.trim().length >= 8) {
    return existing;
  }

  const guestId =
    typeof window.crypto?.randomUUID === "function"
      ? `guest_${window.crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`
      : `guest_${randomId(24)}`;
  window.localStorage.setItem(GUEST_ID_STORAGE_KEY, guestId);
  return guestId;
}

function getSupabaseClient(): SupabaseClient | null {
  if (!supabaseUrl || !supabasePublicKey) {
    return null;
  }

  if (supabaseClient) {
    return supabaseClient;
  }

  supabaseClient = createClient(supabaseUrl, supabasePublicKey, {
    auth: {
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
  });

  return supabaseClient;
}

function identityFromSession(session: Session | null): ClientIdentityState {
  const guestId = ensureGuestId();
  const userId = session?.user?.id ?? null;
  const email =
    typeof session?.user?.email === "string" ? session.user.email : null;
  return {
    mode: userId ? "user" : "guest",
    guestId,
    userId,
    email,
  };
}

export function getGuestId(): string {
  return ensureGuestId();
}

export function isSupabaseIdentityEnabledOnClient(): boolean {
  return getSupabaseClient() != null;
}

export async function resolveSupabaseAccessToken(): Promise<string | null> {
  const client = getSupabaseClient();
  if (!client) return null;

  if (pendingAccessToken) {
    return pendingAccessToken;
  }

  pendingAccessToken = client.auth
    .getSession()
    .then(({ data, error }) => {
      if (error) {
        console.warn("[Identity] Failed to read Supabase session", error);
        return null;
      }
      return data.session?.access_token ?? null;
    })
    .finally(() => {
      pendingAccessToken = null;
    });

  return pendingAccessToken;
}

function requireClient(): SupabaseClient {
  const client = getSupabaseClient();
  if (!client) throw new Error("Supabase client not configured");
  return client;
}

/**
 * Emails a one-time sign-in code; a new address gets an account. The redirect
 * marks the e-mail as AnyCard's: a Supabase project shared with other apps
 * picks each app's template text by `{{ .RedirectTo }}`. It must be on the
 * project's redirect allow list, or Supabase replaces it with the site URL.
 */
export async function sendEmailCode(email: string): Promise<void> {
  const { error } = await requireClient().auth.signInWithOtp({
    email,
    options: {
      shouldCreateUser: true,
      emailRedirectTo:
        import.meta.env.VITE_SUPABASE_EMAIL_REDIRECT_TO?.trim() || undefined,
    },
  });
  if (error) throw error;
}

/** Signs in with the code from the email. */
export async function verifyEmailCode(
  email: string,
  code: string
): Promise<void> {
  const { error } = await requireClient().auth.verifyOtp({
    email,
    token: code,
    type: "email",
  });
  if (error) throw error;
}

export async function signOutSupabaseIdentity(): Promise<void> {
  const client = getSupabaseClient();
  if (!client) return;
  const { error } = await client.auth.signOut();
  if (error) {
    throw error;
  }
}

export function initSupabaseTokenRefresh(
  onTokenRefresh: (token: string | null) => void
): void {
  const client = getSupabaseClient();
  if (!client || tokenRefreshInitialized) {
    return;
  }

  tokenRefreshInitialized = true;
  client.auth.onAuthStateChange((_event, session) => {
    onTokenRefresh(session?.access_token ?? null);
  });
}

export function subscribeClientIdentity(
  listener: (identity: ClientIdentityState) => void
): () => void {
  const client = getSupabaseClient();
  if (!client) {
    listener({
      mode: "guest",
      guestId: ensureGuestId(),
      userId: null,
      email: null,
    });
    return () => {};
  }

  void client.auth
    .getSession()
    .then(({ data }) => {
      listener(identityFromSession(data.session ?? null));
    })
    .catch((error) => {
      console.warn("[Identity] Failed to load initial identity", error);
      listener({
        mode: "guest",
        guestId: ensureGuestId(),
        userId: null,
        email: null,
      });
    });

  const { data } = client.auth.onAuthStateChange((_event, session) => {
    listener(identityFromSession(session));
  });
  return () => {
    data.subscription.unsubscribe();
  };
}

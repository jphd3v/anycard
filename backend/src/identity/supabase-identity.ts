import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getEnvironmentConfig } from "../config.js";

export type VerifiedIdentity = {
  userId: string;
  email: string | null;
};

let identityClient: SupabaseClient | null = null;

/** The secret-key client; null when sign-in is off or not configured. */
export function getIdentityClient(): SupabaseClient | null {
  if (identityClient) return identityClient;
  const config = getEnvironmentConfig();
  if (
    !config.supabaseIdentityEnabled ||
    !config.supabaseUrl ||
    !config.supabaseSecretKey
  ) {
    return null;
  }

  identityClient = createClient(config.supabaseUrl, config.supabaseSecretKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
  return identityClient;
}

/**
 * Whether sign-in, and with it the family gate, is on. It follows the switch
 * alone: with settings missing, tokens can't be checked and every gated
 * request is refused, rather than the gate silently opening.
 */
export function isSupabaseIdentityEnabled(): boolean {
  return getEnvironmentConfig().supabaseIdentityEnabled;
}

/** The part of the Supabase client that resolves an access token to its user. */
type UserLookup = {
  auth: {
    getUser(token: string): Promise<{
      data: {
        user: { id: string; email?: string; is_anonymous?: boolean } | null;
      };
      error: unknown;
    }>;
  };
};

export async function verifySupabaseAccessToken(
  token: string,
  supabase: UserLookup | null = getIdentityClient()
): Promise<VerifiedIdentity | null> {
  if (!supabase) return null;

  const normalized = token.trim();
  if (normalized.length === 0) return null;

  const { data, error } = await supabase.auth.getUser(normalized);
  if (error || !data.user?.id) {
    return null;
  }
  // The Supabase project may host other apps that sign users in anonymously.
  // Those users are not AnyCard identities and must not sit at a table.
  if (data.user.is_anonymous) {
    return null;
  }

  return {
    userId: data.user.id,
    email: typeof data.user.email === "string" ? data.user.email : null,
  };
}

type TableProbe = {
  schema(schema: "anycard"): {
    from(table: string): {
      select(columns: string): {
        limit(
          count: number
        ): PromiseLike<{ error: { message: string } | null }>;
      };
    };
  };
};

const IDENTITY_TABLES = ["players", "games", "game_players"] as const;

/**
 * Fails when a table sign-in uses can't be read. Without this a server ahead
 * of the migrations starts and only fails once people sit down to play.
 */
export async function checkIdentityTables(
  supabase: TableProbe | null = getIdentityClient()
): Promise<void> {
  if (!supabase) throw new Error("Sign-in needs Supabase settings");
  const failures = await Promise.all(
    IDENTITY_TABLES.map(async (table) => {
      const { error } = await supabase
        .schema("anycard")
        .from(table)
        .select("*")
        .limit(1);
      return error ? `anycard.${table} (${error.message})` : null;
    })
  );
  const missing = failures.filter((failure) => failure !== null);
  if (missing.length > 0) {
    throw new Error(
      `Can't reach ${missing.join(", ")}. Apply the Supabase migrations and expose the anycard schema to the Data API.`
    );
  }
}

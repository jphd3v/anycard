import type { BackendRuntimeInfo } from "../state";
import {
  ActiveGamesResponseSchema,
  GameSummaryResponseSchema,
  type ActiveGameSummary,
  type GameSummary,
} from "../../../shared/schemas";
import { SERVER_URL } from "./serverUrl";
import { resolveSupabaseAccessToken } from "../auth/supabase-identity";

const DEFAULT_FETCH_TIMEOUT_MS = 15000;
const SHORT_COMMIT_HASH_LENGTH = 7;

let serverIdentityEnabled: boolean | null = null;

/** What the last `/config` response said about server identity; null before one arrives. */
export function reportedServerIdentityEnabled(): boolean | null {
  return serverIdentityEnabled;
}

function normalizeCommitHash(raw: unknown): string {
  if (typeof raw !== "string") return "dev";
  const trimmed = raw.trim();
  if (!trimmed) return "dev";
  if (!/^[0-9a-fA-F]+$/.test(trimmed)) return trimmed;
  return trimmed.slice(0, SHORT_COMMIT_HASH_LENGTH).toLowerCase();
}

/**
 * Fetch with AbortController timeout to prevent indefinite hangs.
 */
export async function fetchWithTimeout(
  input: RequestInfo | URL,
  init?: RequestInit,
  timeoutMs: number = DEFAULT_FETCH_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(input, {
      ...init,
      signal: controller.signal,
    });
    return response;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function readJsonOrThrow<T>(
  response: Response,
  context: string
): Promise<T> {
  const rawBody = await response.text();

  let parsed: unknown;
  try {
    parsed = rawBody ? JSON.parse(rawBody) : {};
  } catch {
    const compactBody = rawBody.replace(/\s+/g, " ").trim();
    const preview =
      compactBody.length > 120
        ? `${compactBody.slice(0, 120)}...`
        : compactBody || "<empty>";
    const isHtmlResponse =
      preview.toLowerCase().includes("<!doctype html") ||
      preview.toLowerCase().includes("<html");
    const endpoint = response.url || context;

    if (isHtmlResponse) {
      throw new Error(
        `${context}: server returned HTML at ${endpoint}. This usually means the backend URL points to a frontend site instead of the API server.`
      );
    }

    throw new Error(
      `${context}: server returned invalid JSON at ${endpoint} (${preview})`
    );
  }

  if (!response.ok) {
    throw new Error(`${context}: ${response.status}`);
  }

  return parsed as T;
}

/**
 * Which games exist is for the family when the server has sign-in on: the
 * lookups carry the sign-in token, and a refusal (401, 403) means there is
 * nothing to show this browser, not an error.
 */
async function fetchFamilyRoute(path: string): Promise<Response | null> {
  const token = await resolveSupabaseAccessToken();
  const response = await fetchWithTimeout(`${SERVER_URL}${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  return response.status === 401 || response.status === 403 ? null : response;
}

export async function fetchActiveGames(): Promise<ActiveGameSummary[]> {
  const response = await fetchFamilyRoute("/active-games");
  if (!response) return [];
  const context = "Failed to fetch active games";
  const parsed = ActiveGamesResponseSchema.safeParse(
    await readJsonOrThrow<unknown>(response, context)
  );
  if (!parsed.success) throw new Error(`${context}: invalid response`);
  return parsed.data.games;
}

export async function fetchGameInfo(
  gameId: string
): Promise<GameSummary | null> {
  const response = await fetchFamilyRoute(
    `/active-games/${encodeURIComponent(gameId)}`
  );
  if (!response || response.status === 404) return null;
  const context = "Failed to fetch game info";
  const parsed = GameSummaryResponseSchema.safeParse(
    await readJsonOrThrow<unknown>(response, context)
  );
  if (!parsed.success) throw new Error(`${context}: invalid response`);
  return parsed.data.game;
}

export type ServerConfig = {
  identityEnabled?: boolean;
  backendRuntime?: BackendRuntimeInfo;
};

export async function fetchServerConfig(): Promise<ServerConfig> {
  const response = await fetchWithTimeout(`${SERVER_URL}/config`);
  const data = (await readJsonOrThrow(response, "Failed to fetch config")) as {
    identityEnabled?: unknown;
    backendCommitHash?: unknown;
    backendCommitUnixTs?: unknown;
  };
  const identityEnabled =
    typeof data.identityEnabled === "boolean"
      ? data.identityEnabled
      : undefined;
  if (identityEnabled !== undefined) {
    serverIdentityEnabled = identityEnabled;
  }
  const backendCommitHash = normalizeCommitHash(data.backendCommitHash);
  const backendCommitUnixTs =
    typeof data.backendCommitUnixTs === "number" &&
    Number.isFinite(data.backendCommitUnixTs) &&
    data.backendCommitUnixTs >= 0
      ? Math.floor(data.backendCommitUnixTs)
      : null;
  return {
    ...(identityEnabled !== undefined ? { identityEnabled } : {}),
    backendRuntime: {
      commitHash: backendCommitHash,
      commitUnixTs: backendCommitUnixTs,
    },
  };
}

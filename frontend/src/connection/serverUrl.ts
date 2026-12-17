import { platform } from "../platform";

const ALLOW_INSECURE_HTTP = import.meta.env.VITE_ALLOW_INSECURE_HTTP === "true";
const SERVER_URL_OVERRIDE_STORAGE_KEY = "server-url-override";

function normalizeServerUrlInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const withProtocol = /^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//.test(trimmed)
    ? trimmed
    : `${ALLOW_INSECURE_HTTP ? "http" : "https"}://${trimmed}`;

  try {
    const parsed = new URL(withProtocol);
    if (!ALLOW_INSECURE_HTTP && parsed.protocol === "http:") {
      return null;
    }
    if (!parsed.port && parsed.protocol === "http:") {
      parsed.port = "3210";
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

function readServerUrlOverride(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(SERVER_URL_OVERRIDE_STORAGE_KEY);
    if (!raw) return null;
    return normalizeServerUrlInput(raw);
  } catch {
    return null;
  }
}

// The Convex deployment the app plays on. The Android app may be pointed at
// another one in its settings.
export const IS_NATIVE_APP = platform.isNative;

const defaultServerUrl = import.meta.env.VITE_CONVEX_URL?.trim() || null;

export const SERVER_URL: string | null =
  (IS_NATIVE_APP ? readServerUrlOverride() : null) ?? defaultServerUrl;

/** The app was built with, or given, a deployment to play on. */
export const HAS_SERVER_URL = SERVER_URL !== null;

export function getServerUrlOverride(): string | null {
  return readServerUrlOverride();
}

export function setServerUrlOverride(raw: string): string | null {
  if (typeof window === "undefined") return null;
  const normalized = normalizeServerUrlInput(raw);
  if (!normalized) return null;
  window.localStorage.setItem(SERVER_URL_OVERRIDE_STORAGE_KEY, normalized);
  return normalized;
}

export function clearServerUrlOverride(): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(SERVER_URL_OVERRIDE_STORAGE_KEY);
}

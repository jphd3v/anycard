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
      parsed.port = "3000";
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

// The web app always talks to the origin that served it (in development, Vite
// proxies the API to the backend). Only the Android app, whose page comes from
// the WebView's own origin, needs a separate server URL.
export const IS_NATIVE_APP = platform.isNative;

const defaultServerUrl =
  (IS_NATIVE_APP ? import.meta.env.VITE_SERVER_URL : undefined) ??
  (typeof window !== "undefined" && window.location?.origin
    ? window.location.origin
    : "http://localhost:3000");

export const SERVER_URL =
  (IS_NATIVE_APP ? readServerUrlOverride() : null) ?? defaultServerUrl;

/** The Android app was built with, or given, a server to play on. */
export const HAS_NATIVE_SERVER_URL =
  IS_NATIVE_APP &&
  Boolean(import.meta.env.VITE_SERVER_URL || readServerUrlOverride());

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

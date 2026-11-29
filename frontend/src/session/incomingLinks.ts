/**
 * Links that open the app from outside, such as an Android deep link: what
 * they point at is a game path the game session follows like any other
 * navigation.
 */

/** The in-app path an http(s) link points at; null for anything else. */
export function appPathFromUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return null;
  }
}

export type IncomingLinkPorts = {
  currentPath(): string;
  /** Goes to an in-app path (the game session's way in). */
  follow(path: string): void;
};

export function followIncomingUrl(
  rawUrl: string,
  ports: IncomingLinkPorts
): void {
  const path = appPathFromUrl(rawUrl);
  if (path && path !== ports.currentPath()) ports.follow(path);
}

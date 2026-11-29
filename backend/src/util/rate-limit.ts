/**
 * Counts events per key (a connection, an account, an address) in a sliding
 * window, in memory. Keys whose events have all left the window are dropped
 * once many keys are kept, so a flood of fresh keys can't grow it for good.
 */
export function createRateLimit(limit: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  const recent = (key: string, now: number) =>
    (hits.get(key) ?? []).filter((time) => now - time < windowMs);
  const prune = (now: number) => {
    if (hits.size < 10_000) return;
    for (const [key, times] of hits) {
      if (times.every((time) => now - time >= windowMs)) hits.delete(key);
    }
  };
  const record = (key: string, now: number) => {
    prune(now);
    hits.set(key, [...recent(key, now), now]);
  };

  return {
    /** Whether `key` is still under its limit; counts nothing. */
    allows(key: string, now = Date.now()): boolean {
      return recent(key, now).length < limit;
    },
    /** Counts one event for `key`. */
    record(key: string, now = Date.now()): void {
      record(key, now);
    },
    /** Counts one event for `key` when it is under its limit; false if not. */
    take(key: string, now = Date.now()): boolean {
      if (recent(key, now).length >= limit) return false;
      record(key, now);
      return true;
    },
    forget(key: string): void {
      hits.delete(key);
    },
  };
}

export type RateLimit = ReturnType<typeof createRateLimit>;

/**
 * The address a request came from. Behind the host's proxy the socket peer is
 * the proxy, so the last `X-Forwarded-For` entry, the one the nearest proxy
 * added, is used; entries before it are whatever the client sent.
 */
export function clientAddress(
  forwardedFor: string | string[] | undefined,
  peer: string | undefined
): string {
  const header = Array.isArray(forwardedFor)
    ? forwardedFor.join(",")
    : forwardedFor;
  const entries = (header ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  return entries[entries.length - 1] || peer || "unknown";
}

/**
 * Whether an address is this machine. Hosted, every request comes through the
 * proxy with the client's address; only local runs (development, the browser
 * tests' many tables) come from loopback, and they share it.
 */
export function isLoopbackAddress(address: string): boolean {
  return (
    address === "::1" ||
    address.startsWith("127.") ||
    address.startsWith("::ffff:127.")
  );
}

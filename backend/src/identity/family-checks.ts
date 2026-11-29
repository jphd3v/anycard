/**
 * The family check under way for each connection. A connection's first
 * commands can arrive before its membership is known (a reloaded page
 * rejoins its seat at once); the gate waits for the check instead of
 * refusing them.
 */
export function createFamilyChecks<Key extends object>() {
  const pending = new WeakMap<Key, Promise<void>>();
  return {
    /** Records a check for `key`; resolves when it is done, failed or not. */
    track(key: Key, check: Promise<void>): Promise<void> {
      const done = check.catch(() => undefined);
      pending.set(key, done);
      return done;
    },
    /** Resolves once the latest check for `key` is done. */
    settled(key: Key): Promise<void> {
      return pending.get(key) ?? Promise.resolve();
    },
  };
}

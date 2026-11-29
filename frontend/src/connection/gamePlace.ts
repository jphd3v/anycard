/**
 * Where a game lives: on this device or on the server. A game started on the
 * device gets an id with the device's prefix, and that id alone sends every
 * later command for it to the device's engine.
 */

const DEVICE_PREFIX = "local-";

export function isOnDevice(gameId: string): boolean {
  return gameId.startsWith(DEVICE_PREFIX);
}

/** A new id for a game on this device. */
export function newDeviceGameId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return `${DEVICE_PREFIX}${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

import type { Platform } from "./types";

/** A browser keeps its own orientation and opens links in its own tabs. */
export const webPlatform: Platform = {
  isNative: false,
  holdOrientation: () => Promise.resolve(),
  onOpenedByLink: () => () => {},
};

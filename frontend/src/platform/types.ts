/** How the app holds the screen: as the device turns, or always one way. */
export type OrientationChoice = "auto" | "portrait" | "landscape";

/**
 * What the app asks of the device it runs on. Components and game code use
 * this and never import Capacitor (ADR 0007): the web adapter does nothing,
 * the Android adapter calls the plugins.
 */
export interface Platform {
  /** Running inside the installed Android app rather than a browser. */
  readonly isNative: boolean;
  /** Holds the screen to `choice`; "auto" leaves it to the device. */
  holdOrientation(choice: OrientationChoice): Promise<void>;
  /**
   * Calls `handler` with each link that opens the app, the one that launched
   * it first. Returns the function that stops listening.
   */
  onOpenedByLink(handler: (url: string) => void): () => void;
}

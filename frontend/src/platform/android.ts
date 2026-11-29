import { App as CapacitorApp } from "@capacitor/app";
import { ScreenOrientation } from "@capacitor/screen-orientation";
import type { Platform } from "./types";

export const androidPlatform: Platform = {
  isNative: true,

  holdOrientation: (choice) =>
    choice === "auto"
      ? ScreenOrientation.unlock()
      : ScreenOrientation.lock({ orientation: choice }),

  onOpenedByLink: (handler) => {
    let disposed = false;
    void CapacitorApp.getLaunchUrl()
      .then((launch) => {
        if (!disposed && launch?.url) handler(launch.url);
      })
      .catch((error: unknown) => {
        console.warn("Failed to process launch deep link", error);
      });

    const listenerPromise = CapacitorApp.addListener("appUrlOpen", (event) => {
      if (disposed || !event.url) return;
      handler(event.url);
    });

    return () => {
      disposed = true;
      void listenerPromise
        .then((listener) => listener.remove())
        .catch(() => {});
    };
  },
};

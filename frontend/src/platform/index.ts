import { Capacitor } from "@capacitor/core";
import { androidPlatform } from "./android";
import { webPlatform } from "./web";
import type { Platform } from "./types";

export type { OrientationChoice, Platform } from "./types";

/** The device the app runs on; the only place that tells browser from app. */
export const platform: Platform =
  Capacitor.getPlatform() === "android" ? androidPlatform : webPlatform;

import { sfx } from "../../utils/audio";
import { useCallback, useEffect, useState } from "react";

/**
 * Where the player is in the menus. The menus live in the address's hash,
 * so the path stays with the game session, while Back (and Android Back in
 * the app's WebView) walks the menus like pages: every layer opened is one
 * history entry, and Back closes the top one.
 *
 * A hash is a base screen followed by the layers over it, such as
 * `#games/bridge/rules`, `#settings/about` on Home, or `#menu/settings` for
 * Settings over the menu at a table.
 */
export type MenuBase =
  | { screen: "home" }
  | { screen: "my-games" }
  | { screen: "game"; rulesId: string }
  | { screen: "table-menu" };

/** A sheet over a screen or over another layer. */
export type MenuLayer =
  "rules" | "scores" | "sign-in" | "settings" | "about" | "stats";

export type MenuRoute = MenuBase & { layers: MenuLayer[] };

const LAYERS: readonly MenuLayer[] = [
  "rules",
  "scores",
  "sign-in",
  "settings",
  "about",
  "stats",
];
const isLayer = (segment: string): segment is MenuLayer =>
  (LAYERS as readonly string[]).includes(segment);

export function parseMenuRoute(hash: string): MenuRoute {
  const segments = hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  const [section, rulesId] = segments;
  const layersFrom = (start: number) => segments.slice(start).filter(isLayer);
  if (section === "my-games")
    return { screen: "my-games", layers: layersFrom(1) };
  if (section === "menu")
    return { screen: "table-menu", layers: layersFrom(1) };
  if (section === "games" && rulesId) {
    return {
      screen: "game",
      rulesId: decodeURIComponent(rulesId),
      layers: layersFrom(2),
    };
  }
  return { screen: "home", layers: layersFrom(0) };
}

function menuRouteHash(route: MenuRoute): string {
  const base =
    route.screen === "my-games"
      ? ["my-games"]
      : route.screen === "table-menu"
        ? ["menu"]
        : route.screen === "game"
          ? ["games", encodeURIComponent(route.rulesId)]
          : [];
  const segments = [...base, ...route.layers];
  return segments.length > 0 ? `#${segments.join("/")}` : "";
}

/** How many history entries the route stands on above its bare path. */
export function menuRouteDepth(route: MenuRoute): number {
  return (route.screen === "home" ? 0 : 1) + route.layers.length;
}

export function useMenuRoute(): {
  route: MenuRoute;
  open: (route: MenuRoute) => void;
  /** Opens a layer over the current route. */
  openLayer: (layer: MenuLayer) => void;
  back: () => void;
  /** Goes back `steps` entries at once, such as the menu with Settings on it. */
  backBy: (steps: number) => void;
  clear: () => void;
  /** Re-reads the address after something else changed it, such as a table. */
  sync: () => void;
} {
  const [route, setRoute] = useState(() =>
    parseMenuRoute(window.location.hash)
  );

  useEffect(() => {
    const sync = () => setRoute(parseMenuRoute(window.location.hash));
    window.addEventListener("popstate", sync);
    window.addEventListener("hashchange", sync);
    return () => {
      window.removeEventListener("popstate", sync);
      window.removeEventListener("hashchange", sync);
    };
  }, []);

  const open = useCallback((next: MenuRoute) => {
    const { pathname, search } = window.location;
    window.history.pushState(
      null,
      "",
      `${pathname}${search}${menuRouteHash(next)}`
    );
    sfx.play("key");
    setRoute(next);
  }, []);

  const openLayer = useCallback(
    (layer: MenuLayer) => {
      const current = parseMenuRoute(window.location.hash);
      open({ ...current, layers: [...current.layers, layer] });
    },
    [open]
  );

  const backBy = useCallback((steps: number) => {
    if (steps <= 0) return;
    if (window.history.length > steps && window.location.hash) {
      window.history.go(-steps);
      return;
    }
    const { pathname, search } = window.location;
    window.history.replaceState(null, "", `${pathname}${search}`);
    setRoute({ screen: "home", layers: [] });
  }, []);

  const back = useCallback(() => backBy(1), [backBy]);

  /** Drops the open layer without a history step, before leaving for a table. */
  const clear = useCallback(() => {
    const { pathname, search } = window.location;
    window.history.replaceState(null, "", `${pathname}${search}`);
    setRoute({ screen: "home", layers: [] });
  }, []);

  const sync = useCallback(
    () => setRoute(parseMenuRoute(window.location.hash)),
    []
  );

  return { route, open, openLayer, back, backBy, clear, sync };
}

import { useEffect, useRef } from "react";
import {
  menuRouteDepth,
  parseMenuRoute,
  type useMenuRoute,
} from "./useMenuRoute";

/**
 * Gives the menu at a table its own history entry (`#menu`), so the layers
 * opened from it return to it and Back closes it. The table opens and
 * closes the menu through `isMenuOpen`; Back and Forward move the address.
 * Each side follows the other only when its own input changed, so neither
 * undoes the other while a history step is still on its way.
 */
export function useTableMenuHistory({
  menu,
  atTable,
  isMenuOpen,
  setIsMenuOpen,
}: {
  menu: ReturnType<typeof useMenuRoute>;
  atTable: boolean;
  isMenuOpen: boolean;
  setIsMenuOpen: (open: boolean) => void;
}) {
  const inMenu = menu.route.screen === "table-menu";
  const previous = useRef({ atTable, isMenuOpen, inMenu });

  useEffect(() => {
    const before = previous.current;
    previous.current = { atTable, isMenuOpen, inMenu };
    if (!atTable) return;

    const live = parseMenuRoute(window.location.hash);
    if (!before.atTable) {
      // A reload or a link may land on a layer that nothing opened here.
      if (live.screen === "table-menu" && !isMenuOpen) menu.clear();
      return;
    }
    if (before.isMenuOpen !== isMenuOpen) {
      if (isMenuOpen && live.screen !== "table-menu") {
        menu.open({ screen: "table-menu", layers: [] });
      } else if (!isMenuOpen && live.screen === "table-menu") {
        menu.backBy(menuRouteDepth(live));
      }
      return;
    }
    if (before.inMenu !== inMenu && inMenu !== isMenuOpen) {
      setIsMenuOpen(inMenu);
    }
  }, [atTable, isMenuOpen, inMenu, menu, setIsMenuOpen]);
}

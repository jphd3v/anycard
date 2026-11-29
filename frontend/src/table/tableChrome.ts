import type { AttentionCommand, TableWidget } from "./widgetAttention";

/**
 * Table chrome: the panels around the board (game menu, header scoreboard,
 * game log) and the attention cues that open them. One module opens and
 * closes them, routes a widget choice to the docked copy on the table when
 * there is one, and owns every timer it starts, so leaving a game cancels
 * them all. The actions panel is not among them: it shows whenever the
 * viewer has more actions to choose from than the bar holds.
 */

export type ChromePanel = "menu" | "scoreboard" | "log";

export type ChromeClock = {
  setTimeout(callback: () => void, ms: number): number;
  clearTimeout(handle: number): void;
};

export type TableChromePorts = {
  clock: ChromeClock;
  panels: {
    isOpen(panel: ChromePanel): boolean;
    set(panel: ChromePanel, open: boolean): void;
  };
  /** Points at the copy of a widget docked on the table. */
  highlight(widget: TableWidget): void;
  /** Applies a group of panel changes together, e.g. in a view transition. */
  batch(update: () => void): void;
};

export interface TableChrome {
  /** Carries out what the widget attention policy decided. */
  apply(commands: readonly AttentionCommand[]): void;
  /** The scores choice: point at the docked copy if there is one, else toggle. */
  clickScoreboard(docked: boolean): void;
  /** Opens or closes a panel as one change, as tapping its button does. */
  toggle(panel: ChromePanel): void;
  /** Closes a panel as one change, with whatever opens in its place. */
  close(panel: ChromePanel, alongside?: () => void): void;
  closeAll(options?: { delayMs?: number }): void;
  /** Leaving or switching games: cancel pending cues and close everything. */
  reset(): void;
}

export function createTableChrome(ports: TableChromePorts): TableChrome {
  const { clock, panels } = ports;
  /** Delayed closes; only leaving cancels them. */
  const timers = new Set<number>();

  const later = (callback: () => void, ms: number) => {
    const handle = clock.setTimeout(() => {
      timers.delete(handle);
      callback();
    }, ms);
    timers.add(handle);
  };

  const ALL_PANELS: ChromePanel[] = ["menu", "scoreboard", "log"];

  const close = (only?: ReadonlySet<ChromePanel>) =>
    ports.batch(() => {
      for (const panel of ALL_PANELS) {
        if (only && !only.has(panel)) continue;
        panels.set(panel, false);
      }
    });

  const apply = (command: AttentionCommand) => {
    switch (command.kind) {
      case "open-scoreboard":
        panels.set("scoreboard", true);
        return;
      case "close-scoreboard":
        panels.set("scoreboard", false);
        return;
      case "highlight":
        ports.highlight(command.widget);
        return;
    }
  };

  return {
    apply(commands) {
      commands.forEach(apply);
    },

    clickScoreboard(docked) {
      if (docked) {
        panels.set("scoreboard", false);
        ports.highlight("scoreboards");
        return;
      }
      panels.set("scoreboard", !panels.isOpen("scoreboard"));
    },

    toggle(panel) {
      ports.batch(() => panels.set(panel, !panels.isOpen(panel)));
    },

    close(panel, alongside) {
      ports.batch(() => {
        panels.set(panel, false);
        alongside?.();
      });
    },

    closeAll({ delayMs = 0 } = {}) {
      if (delayMs <= 0) {
        close();
        return;
      }
      // Only what is open now: a panel the player opens before the delay
      // runs out (the menu, during a deal) stays open.
      const openNow = new Set(
        ALL_PANELS.filter((panel) => panels.isOpen(panel))
      );
      later(() => close(openNow), delayMs);
    },

    reset() {
      timers.forEach((timer) => clock.clearTimeout(timer));
      timers.clear();
      close();
    },
  };
}

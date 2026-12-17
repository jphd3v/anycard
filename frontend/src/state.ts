import { atom } from "jotai";
import { atomWithImmer } from "jotai-immer";
import { atomWithStorage } from "jotai/utils";
import { DEFAULT_CARD_SET, type CardSetId } from "./cardSets";
import { CARD_SET_STORAGE_KEY } from "./app/constants";
import { createCardSetStorage } from "./utils/cardSetStorage";
import type { Language } from "./i18n";
import type {
  ActiveGameSummary,
  GameLogEntry,
  SeatStatus,
} from "../../shared/schemas";
import type { Text } from "../../shared/phrase";
import type { RecentGameEntry } from "./session/gameSession";
import type { GameResult } from "./session/gameResults";

export type AvailableGame = {
  id: string;
  name: string;
  description?: string;
  tagline?: string;
  category?: string;
  players?: number;
};

export type { RecentGameEntry };

export type BackendRuntimeInfo = {
  commitHash: string;
  commitUnixTs: number | null;
};

export type StatusTone = "info" | "success" | "error" | "neutral" | "warning";
export type StatusSource = "app" | "engine" | "rules" | "ai";

export interface FatalErrorState {
  message: string;
  source?: "ai" | "rules" | "engine";
}

export type StatusMessage = {
  id: number;
  tone: StatusTone;
  message: Text;
  source: StatusSource;
  /** Fading out: shown a moment longer, then removed. */
  leaving?: boolean;
};

// Read on init: the game session takes its starting player id from here.
export const playerIdAtom = atomWithStorage<string | null>(
  "player-id",
  null,
  undefined,
  { getOnInit: true }
);
export const gameIdAtom = atom<string>("");
export const statusMessageAtom = atom<StatusMessage[]>([]);
export const seatStatusAtom = atom<SeatStatus[]>([]);
export const gameSeedAtom = atom<string | null>(null);
/** Whether the server can be reached; connecting until it first answers. */
export type ServerConnectionState = "connecting" | "online" | "offline";
export const connectionAtom = atom<ServerConnectionState>("connecting");
export const rulesIdAtom = atom<string | null>(null);
export const cardSetAtom = atomWithStorage<CardSetId>(
  CARD_SET_STORAGE_KEY,
  DEFAULT_CARD_SET,
  createCardSetStorage(() =>
    typeof window === "undefined" ? undefined : window.localStorage
  ),
  { getOnInit: true }
);

// Transient UI highlights for “what just happened?”
export const highlightedActionIdAtom = atom<string | null>(null);
export const highlightedActionLabelAtom = atom<Text | null>(null);
export const highlightedScoreboardCellsAtom = atom<Record<string, string[]>>(
  {}
);

export const pileSortSelectionsAtom = atom<Record<string, string>>({});

export const isEvaluatingMoveAtom = atom(false);

export const availableGamesAtom = atomWithImmer<AvailableGame[]>([]);

export const activeGamesAtom = atomWithImmer<ActiveGameSummary[]>([]);
/** The new player's welcome has been answered; it shows once. */
export const welcomedAtom = atomWithStorage<boolean>("welcomed", false);
export const recentGamesAtom = atomWithStorage<RecentGameEntry[]>(
  "recent-games",
  []
);

/** How the viewer's finished games went, for Statistics; see `gameResults.ts`. */
export const gameResultsAtom = atomWithStorage<GameResult[]>(
  "game-results",
  []
);

/** Rules ids the player starred in the games list, kept on this device. */
export const favoriteGamesAtom = atomWithStorage<string[]>(
  "favorite-games",
  []
);

export const gameLogAtom = atom<GameLogEntry[]>([]);
export const gameLogVisibleAtom = atom(false);
export const gameLogFailedAtom = atom(false);
export const isMenuOpenAtom = atom(false);
export const isScoreboardOpenAtom = atom(false);
/**
 * The height of the actions panel open over the table, 0 while it is closed.
 * The phone's table keeps the middle's cards above it.
 */
export const actionsPanelHeightAtom = atom(0);

export const fatalErrorAtom = atom<FatalErrorState | null>(null);

export const backendRuntimeAtom = atom<BackendRuntimeInfo | null>(null);

export type MoveType = "click" | "drag";

export const moveTypeAtom = atomWithStorage<MoveType>("move-type", "click");

export const soundEnabledAtom = atomWithStorage(
  "sound-enabled",
  true,
  undefined,
  { getOnInit: true }
);

export const musicEnabledAtom = atomWithStorage(
  "music-enabled",
  false,
  undefined,
  {
    getOnInit: true,
  }
);
export const musicVolumeAtom = atomWithStorage("music-volume", 25, undefined, {
  getOnInit: true,
});

/** The language chosen in Settings, or null to follow the device's. */
export const languageChoiceAtom = atomWithStorage<Language | null>(
  "language",
  null,
  undefined,
  { getOnInit: true }
);

/** Whether the piles a chosen card may go to are ringed; an advanced option. */
export const highlightTargetsAtom = atomWithStorage("highlight-targets", true);

/** Whether dealt cards appear at once rather than fly out; an advanced option. */
export const skipDealsAtom = atomWithStorage("skip-deals", false, undefined, {
  getOnInit: true,
});

/** How the app holds the screen: as the device turns, or always one way. */
export type ScreenOrientationSetting = "auto" | "portrait" | "landscape";

export const screenOrientationAtom = atomWithStorage<ScreenOrientationSetting>(
  "screen-orientation",
  "auto"
);

// For test mode click-to-move functionality
export interface SelectedCardState {
  fromPileId: string;
  cardId: number;
}

export const selectedCardAtom = atom<SelectedCardState | null>(null);

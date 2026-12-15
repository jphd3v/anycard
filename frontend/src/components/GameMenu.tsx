import { isOver } from "../../../shared/outcome";
import type { GameLayout } from "../../../shared/schemas";
import { resolvePile } from "../table/resolvePile";
import { pileName } from "../table/pileName";
import { useAtom, useAtomValue } from "jotai";
import {
  isMenuOpenAtom,
  playerIdAtom,
  pileSortSelectionsAtom,
  seatStatusAtom,
} from "../state";
import { useTableChrome } from "../table/TableChromeContext";
import { Sheet } from "./Home/Sheet";
import { Segmented } from "./Home/Segmented";
import { CopyRow, Disclosure, MenuGroup, MenuRow } from "./Home/menuControls";
import { AdvancedSwitches } from "./Home/AdvancedSwitches";
import { MenuIcons } from "./Home/menuIcons";
import { t } from "../i18n";
import { usePresentedView } from "../presenter/presented";
import { seatName } from "../i18n/gameText";

interface GameMenuProps {
  gameId: string;
  layout: GameLayout | null;
  onRules: () => void;
  onScores: () => void;
  onLog: () => void;
  seed: string;
  onResetSeed: () => void;
  onRestartHand: () => void;
  onExit: () => void;
  onSettings: () => void;
  /** Lets a bot play an away player's seat until they come back. */
  onLetBotPlay: (seatId: string) => void;
  displayName: string;
  isBlocked?: boolean;
}

export function GameMenu({
  gameId,
  layout,
  onRules,
  onScores,
  onLog,
  seed,
  onResetSeed,
  onRestartHand,
  onExit,
  onSettings,
  onLetBotPlay,
  displayName,
  isBlocked = false,
}: GameMenuProps) {
  const isOpen = useAtomValue(isMenuOpenAtom);
  const chrome = useTableChrome();
  const view = usePresentedView();
  const playerId = useAtomValue(playerIdAtom);
  const seats = useAtomValue(seatStatusAtom);
  const [sortSelections, setSortSelections] = useAtom(pileSortSelectionsAtom);
  const hands = (view?.piles ?? [])
    .filter((pile) => pile.ownerId === playerId)
    .map((pile) =>
      resolvePile(pile, layout, sortSelections, playerId, view?.seats)
    )
    .filter(
      (pile) =>
        pile.isHand &&
        pile.allowViewerSort &&
        (pile.style?.sort?.options?.length ?? 0) > 1
    );
  if (!isOpen) return null;

  const close = () => {
    if (!isBlocked) chrome.close("menu");
  };
  const openPanel = (open: () => void) => chrome.close("menu", open);
  const others = seats.filter(
    (seat) => seat.playerId !== playerId && (seat.occupied || seat.bot)
  );
  const company = others.length
    ? others.every((seat) => seat.bot)
      ? t("against bots")
      : t("with others")
    : "";
  // People who hold a seat but are not at the table: a bot may play for them.
  const awaySeats =
    view && !isOver(view)
      ? (view.seats ?? []).filter(
          (seat) => seat.presence === "away" && seat.seatId !== playerId
        )
      : [];
  const turn =
    view && isOver(view)
      ? t("Game finished")
      : view?.currentPlayer === playerId
        ? t("Your turn")
        : t("Their turn");
  return (
    <Sheet
      title={displayName}
      subtitle={[turn, company].filter(Boolean).join(" · ")}
      onClose={close}
      testId="game-menu"
    >
      <div className="game-menu-options flex flex-col gap-4">
        <div className="flex flex-col gap-3">
          <button
            type="button"
            className="menu-button-gold w-full gap-2"
            onClick={close}
          >
            {MenuIcons.play}
            {t("Continue game")}
          </button>
          <div className="grid grid-cols-3 gap-2">
            <button type="button" className="game-menu-tile" onClick={onRules}>
              {MenuIcons.book}
              {t("Rules")}
            </button>
            <button
              type="button"
              className="game-menu-tile"
              disabled={!view?.scoreboards.length}
              onClick={onScores}
            >
              {MenuIcons.chart}
              {t("Scores")}
            </button>
            <button type="button" className="game-menu-tile" onClick={onLog}>
              {MenuIcons.clock}
              {t("Game log")}
            </button>
          </div>
        </div>
        <div className="flex flex-col gap-3">
          {awaySeats.length > 0 && (
            <MenuGroup>
              {awaySeats.map((seat) => {
                const name = seatName(view?.seats ?? [], seat.seatId);
                return (
                  <MenuRow
                    key={seat.seatId}
                    icon={MenuIcons.play}
                    title={t("Let a bot play for {name}", { name })}
                    sub={t("{name} gets the seat back on return", { name })}
                    onClick={() => openPanel(() => onLetBotPlay(seat.seatId))}
                    testId={`menu-bot-for:${seat.seatId}`}
                  />
                );
              })}
            </MenuGroup>
          )}
          <MenuGroup>
            <MenuRow
              icon={MenuIcons.replay}
              title={t("Play this hand again")}
              sub={t("Same cards, from the start")}
              onClick={onRestartHand}
            />
            <MenuRow
              icon={MenuIcons.shuffle}
              title={t("Deal a new hand")}
              sub={t("New cards for everyone")}
              onClick={onResetSeed}
            />
            <MenuRow
              icon={MenuIcons.gear}
              title={t("Settings")}
              sub={t("Cards, sounds and music")}
              onClick={onSettings}
              testId="menu-settings"
            />
          </MenuGroup>
        </div>
        <div className="flex flex-col items-center gap-1.5">
          <button type="button" className="menu-home-button" onClick={onExit}>
            {MenuIcons.home}
            {t("Back to Home")}
          </button>
          <p className="text-center text-[0.875rem] text-ink-muted">
            {t("The game is kept; continue it from Home.")}
          </p>
        </div>
        <Disclosure
          icon={MenuIcons.tools}
          label={t("Advanced options")}
          sub={t("Game ID, seed, highlights, dealing, sorting")}
        >
          <CopyRow label={t("Game ID")} value={gameId} />
          <CopyRow label={t("Seed")} value={seed} />
          <AdvancedSwitches />
          {view?.piles
            .filter((pile) => pile.role === "stock")
            .map((pile) => (
              <div
                key={pile.id}
                className="menu-row"
                data-testid={`menu-pile-count:${pile.id}`}
              >
                <span className="menu-row-text">
                  <span className="menu-row-title first-letter:uppercase">
                    {pileName(pile, {
                      layout,
                      seats: view.seats,
                      viewerSeatId: playerId,
                    })}
                  </span>
                  <span className="menu-row-sub">
                    {(pile.totalCards ?? pile.cards.length) === 1
                      ? t("1 card")
                      : t("{n} cards", {
                          n: pile.totalCards ?? pile.cards.length,
                        })}
                  </span>
                </span>
              </div>
            ))}
          {hands.map((hand) => {
            const label =
              hands.length === 1
                ? t("Sort hand")
                : t("Sort hand: {hand}", { hand: hand.label });
            return (
              <div key={hand.id} className="menu-row flex-col items-stretch">
                <span className="menu-row-title">{label}</span>
                <Segmented
                  name={`sort-${hand.id}`}
                  label={label}
                  value={hand.sortId ?? ""}
                  options={(hand.style?.sort?.options ?? []).map((option) => ({
                    value: option.id,
                    label: option.label ?? option.id,
                  }))}
                  onChange={(value) =>
                    setSortSelections((prev) => ({ ...prev, [hand.id]: value }))
                  }
                />
              </div>
            );
          })}
        </Disclosure>
      </div>
    </Sheet>
  );
}

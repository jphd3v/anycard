import { outcomeNames, outcomeOfWinnerName } from "../../shared/outcome.js";
import type {
  GameEvent,
  GameLogEntry,
  GameState,
  PersistedExecutedIntent,
} from "../../shared/schemas.js";
import { GameLogEntrySchema } from "../../shared/schemas.js";
import type { GamePlugin } from "./rules/interface.js";
import { applyEvent } from "./event-application.js";
import { formatCard } from "./util/card-notation.js";
import { isPileVisibleToPlayer } from "./visibility.js";
import {
  isPhrase,
  phrase,
  seatText,
  withSeatRefs,
  type Phrase,
  type Text,
} from "../../shared/phrase.js";

function getPlayerLabel(state: GameState, playerId: string | null): Text {
  if (!playerId) return phrase("The game");
  if (state.players.some((entry) => entry.id === playerId)) {
    return seatText(playerId);
  }
  // A winner that is no seat, such as a team or a tie, in the game's words.
  return phrase(playerId);
}

function getPileLabel(state: GameState, pileId: string): Text {
  const overrideLabel = state.pileProperties?.[pileId]?.label;
  if (isPhrase(overrideLabel)) return overrideLabel;
  if (typeof overrideLabel === "string" && overrideLabel.trim().length > 0) {
    return overrideLabel;
  }
  return pileId;
}

function describeCard(state: GameState, cardId: number): string {
  const card = state.cards[cardId];
  if (!card) return `#${cardId}`;
  return formatCard(card.rank, card.suit);
}

function describeCardBatch(state: GameState, cardIds: number[]): string {
  if (cardIds.length === 0) return "";
  const labels = cardIds.map((cardId) => describeCard(state, cardId));
  if (labels.length <= 4) {
    return labels.join(", ");
  }
  return `${labels.slice(0, 3).join(", ")}, +${labels.length - 3}`;
}

function isPileVisibleToViewer(
  state: GameState,
  pileId: string,
  viewerId?: string
): boolean {
  if (!viewerId) return true;
  const pile = state.piles[pileId];
  if (!pile) return false;
  return isPileVisibleToPlayer(pile, viewerId);
}

/**
 * A log entry names the cards if the viewer saw them at either end: a card
 * that left the viewer's own hand face-down is still known to them. Animation
 * events (viewer-projection.ts) redact by destination only, because they show
 * the card as it lands.
 */
function canViewerSeeMovedCards(
  state: GameState,
  event: Extract<GameEvent, { type: "move-cards" }>,
  viewerId?: string
): boolean {
  if (!viewerId) return true;
  return (
    isPileVisibleToViewer(state, event.fromPileId, viewerId) ||
    isPileVisibleToViewer(state, event.toPileId, viewerId)
  );
}

const MIN_VALID_EVENT_TIMESTAMP_MS = Date.UTC(2000, 0, 1);
const MAX_VALID_EVENT_TIMESTAMP_MS = Date.UTC(2100, 0, 1);

function eventTimestampToIso(eventId: number): string | undefined {
  if (!Number.isFinite(eventId)) return undefined;
  const ts = Math.trunc(eventId);
  if (ts < MIN_VALID_EVENT_TIMESTAMP_MS || ts > MAX_VALID_EVENT_TIMESTAMP_MS) {
    return undefined;
  }
  return new Date(ts).toISOString();
}

function readNumberField(value: unknown, key: string): number | null {
  if (!value || typeof value !== "object") return null;
  const candidate = (value as Record<string, unknown>)[key];
  if (typeof candidate !== "number" || !Number.isFinite(candidate)) return null;
  return candidate;
}

function readTextField(value: unknown, key: string): Text | null {
  if (!value || typeof value !== "object") return null;
  const candidate = (value as Record<string, unknown>)[key];
  if (isPhrase(candidate)) return candidate;
  if (typeof candidate !== "string") return null;
  const trimmed = candidate.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function readRecapEntries(value: unknown): Text[] {
  if (!value || typeof value !== "object") return [];
  const recap = (value as Record<string, unknown>).recap;
  if (!Array.isArray(recap)) return [];
  return recap.flatMap((entry): Text[] => {
    if (isPhrase(entry)) return [entry];
    if (typeof entry !== "string") return [];
    const trimmed = entry.trim();
    return trimmed.length > 0 ? [trimmed] : [];
  });
}

const sameText = (a: Text | undefined, b: Text | undefined) =>
  JSON.stringify(a) === JSON.stringify(b);

function detectRoundMessages(previous: unknown, next: unknown): Text[] {
  const markers: Array<{ key: string; started: Phrase }> = [
    { key: "dealNumber", started: phrase("Deal {n} started.") },
    { key: "roundNumber", started: phrase("Round {n} started.") },
    { key: "handNumber", started: phrase("Hand {n} started.") },
  ];
  const out: Text[] = [];

  for (const marker of markers) {
    const previousValue = readNumberField(previous, marker.key);
    const nextValue = readNumberField(next, marker.key);
    if (nextValue == null) continue;
    if (previousValue == null || previousValue !== nextValue) {
      out.push({ ...marker.started, params: { n: nextValue } });
    }
  }

  const previousResult = readTextField(previous, "result");
  const nextResult = readTextField(next, "result");
  if (nextResult && !sameText(nextResult, previousResult ?? undefined)) {
    out.push(nextResult);
  }

  return out;
}

function detectRecapMessages(previous: unknown, next: unknown): Text[] {
  const previousRecap = readRecapEntries(previous);
  const nextRecap = readRecapEntries(next);
  if (nextRecap.length === 0) return [];
  if (nextRecap.length <= previousRecap.length) return [];

  const hasPrefix = previousRecap.every((entry, index) =>
    sameText(nextRecap[index], entry)
  );
  if (!hasPrefix) {
    return [nextRecap[nextRecap.length - 1]];
  }
  return nextRecap.slice(previousRecap.length);
}

function resolveActionIntentLabel(state: GameState, actionId: string): Text {
  const actionCell = state.actions?.cells?.find((cell) => cell.id === actionId);
  if (isPhrase(actionCell?.label)) return actionCell.label;
  const label =
    typeof actionCell?.label === "string" ? actionCell.label.trim() : "";
  if (label.length > 0) return label;
  return actionId;
}

function buildGenericGameLog(
  initialState: GameState,
  events: GameEvent[],
  importedEventCount: number,
  executedIntents: PersistedExecutedIntent[],
  importedExecutedIntentCount: number,
  viewerId?: string
): GameLogEntry[] {
  const entries: GameLogEntry[] = [];
  const addEntry = (entry: Omit<GameLogEntry, "index">) => {
    entries.push({
      ...entry,
      index: entries.length,
    });
  };

  let state = initialState;
  let currentPlayer = initialState.currentPlayer;
  let currentTurn = currentPlayer ? 1 : 0;
  let previousRulesState = initialState.rulesState;
  const actionIntents = executedIntents.filter(
    (intent): intent is Extract<PersistedExecutedIntent, { type: "action" }> =>
      intent.type === "action"
  );
  let nextActionIntentIndex = 0;
  let currentActionGroup: {
    actorId: string | null;
    turnNumber: number;
    timestamp?: string;
    intentTimestampMs: number | null;
    imported: boolean;
    message: Text;
    actionId?: string;
    hasExplicitActionEntry: boolean;
    hasSeenNonAnnounceEvent: boolean;
  } | null = null;
  const setupTimestamp =
    events.length > 0 ? eventTimestampToIso(events[0].id) : undefined;
  const setupImported = importedEventCount > 0;

  addEntry({
    turnNumber: 0,
    kind: "setup",
    message: phrase("Game started: {game}.", {
      game: phrase(initialState.gameName),
    }),
    timestamp: setupTimestamp,
    imported: setupImported,
  });

  if (currentPlayer) {
    addEntry({
      turnNumber: currentTurn,
      kind: "turn",
      message: phrase("{player}'s turn.", {
        player: getPlayerLabel(state, currentPlayer),
      }),
      actorId: currentPlayer,
      eventType: "set-current-player",
      timestamp: setupTimestamp,
      imported: setupImported,
    });
  }

  const startActionGroup = (
    event: GameEvent,
    eventTimestamp: string | undefined,
    isImportedEvent: boolean
  ) => {
    if (currentActionGroup) return;
    const matchingIntent = actionIntents[nextActionIntentIndex];
    const hasMatchingIntent = matchingIntent?.type === "action";
    if (hasMatchingIntent) {
      nextActionIntentIndex += 1;
    }
    const actorId =
      matchingIntent?.playerId ??
      event.initiatedByPlayerId ??
      event.playerId ??
      currentPlayer ??
      null;
    const turnNumber = matchingIntent?.turnNumber ?? currentTurn;
    const timestamp = matchingIntent?.timestamp ?? eventTimestamp;
    const intentTimestampMs = matchingIntent
      ? Date.parse(matchingIntent.timestamp)
      : null;
    const message = matchingIntent
      ? resolveActionIntentLabel(state, matchingIntent.action)
      : phrase("Action done.");
    const imported = hasMatchingIntent
      ? nextActionIntentIndex <= Math.max(0, importedExecutedIntentCount)
      : isImportedEvent;

    currentActionGroup = {
      actorId,
      turnNumber,
      timestamp,
      intentTimestampMs: Number.isFinite(intentTimestampMs)
        ? intentTimestampMs
        : null,
      imported,
      message,
      ...(matchingIntent ? { actionId: matchingIntent.action } : {}),
      hasExplicitActionEntry: false,
      hasSeenNonAnnounceEvent: false,
    };
  };

  const flushActionGroup = () => {
    if (!currentActionGroup) return;
    if (!currentActionGroup.hasExplicitActionEntry) {
      addEntry({
        turnNumber: currentActionGroup.turnNumber,
        kind: "action",
        message: currentActionGroup.message,
        actorId: currentActionGroup.actorId,
        eventType: "action-intent",
        timestamp: currentActionGroup.timestamp,
        imported: currentActionGroup.imported,
        ...(currentActionGroup.actionId
          ? { actionId: currentActionGroup.actionId }
          : {}),
      });
    }
    currentActionGroup = null;
  };

  const getCurrentActionGroupIntentTimestampMs = (): number | null =>
    currentActionGroup ? currentActionGroup.intentTimestampMs : null;

  const markCurrentActionGroupHasExplicitEntry = () => {
    if (currentActionGroup) {
      currentActionGroup.hasExplicitActionEntry = true;
    }
  };

  const markCurrentActionGroupHasSeenNonAnnounceEvent = () => {
    if (currentActionGroup) {
      currentActionGroup.hasSeenNonAnnounceEvent = true;
    }
  };

  const canTreatCurrentAnnounceAsAction = (): boolean => {
    return (
      currentActionGroup !== null &&
      !currentActionGroup.hasExplicitActionEntry &&
      !currentActionGroup.hasSeenNonAnnounceEvent
    );
  };

  for (const [eventIndex, event] of events.entries()) {
    const eventTimestamp = eventTimestampToIso(event.id);
    const isImported = eventIndex < importedEventCount;
    const isActionIntentEvent = event.initiatedByIntentType === "action";
    if (isActionIntentEvent) {
      const activeIntentTimestampMs = getCurrentActionGroupIntentTimestampMs();
      if (
        activeIntentTimestampMs != null &&
        Number.isFinite(event.id) &&
        event.id > activeIntentTimestampMs
      ) {
        flushActionGroup();
      }
      startActionGroup(event, eventTimestamp, isImported);
    } else {
      flushActionGroup();
    }
    if (isActionIntentEvent && event.type !== "announce") {
      markCurrentActionGroupHasSeenNonAnnounceEvent();
    }
    switch (event.type) {
      case "move-cards": {
        const actorId = event.playerId ?? currentPlayer;
        const actor =
          event.executorRole === "system"
            ? phrase("The game")
            : getPlayerLabel(state, actorId);
        const fromPile = getPileLabel(state, event.fromPileId);
        const toPile = getPileLabel(state, event.toPileId);
        const cardSummary = describeCardBatch(state, event.cardIds);
        const cardsVisible = canViewerSeeMovedCards(state, event, viewerId);
        const n = event.cardIds.length;
        const params = {
          actor,
          from: fromPile,
          to: toPile,
          cards: cardSummary,
          n,
        };
        const message = cardsVisible
          ? n === 1
            ? phrase("{actor} moved {cards} from {from} to {to}.", params)
            : phrase(
                "{actor} moved {n} cards from {from} to {to} ({cards}).",
                params
              )
          : n === 1
            ? phrase("{actor} moved a hidden card from {from} to {to}.", params)
            : phrase(
                "{actor} moved {n} hidden cards from {from} to {to}.",
                params
              );
        addEntry({
          turnNumber: currentTurn,
          kind: "move",
          message,
          actorId: event.executorRole === "system" ? null : (actorId ?? null),
          eventType: event.type,
          timestamp: eventTimestamp,
          imported: isImported,
          move: {
            from: event.fromPileId,
            to: event.toPileId,
            count: n,
            ...(cardsVisible ? { cards: cardSummary } : {}),
          },
        });
        break;
      }
      case "announce": {
        const announceKind = event.announceKind;
        let logKind: GameLogEntry["kind"];

        if (announceKind === "action") {
          logKind = "action";
          markCurrentActionGroupHasExplicitEntry();
        } else if (announceKind === "score") {
          logKind = "score";
        } else if (announceKind === "announce") {
          logKind = "announce";
        } else {
          // Backward-compatible fallback for legacy rule modules that
          // haven't started emitting explicit announceKind yet.
          const isActionAnnounce = canTreatCurrentAnnounceAsAction();
          if (isActionAnnounce) {
            markCurrentActionGroupHasExplicitEntry();
          }
          logKind = isActionAnnounce ? "action" : "announce";
        }
        addEntry({
          turnNumber: currentTurn,
          kind: logKind,
          message: event.text,
          actorId: event.playerId,
          eventType: event.type,
          timestamp: eventTimestamp,
          imported: isImported,
        });
        break;
      }
      case "set-rules-state": {
        const roundMessages = detectRoundMessages(
          previousRulesState,
          event.rulesState
        );
        for (const message of roundMessages) {
          addEntry({
            turnNumber: currentTurn,
            kind: "round",
            message: withSeatRefs(message, state.players),
            actorId: event.playerId,
            eventType: event.type,
            timestamp: eventTimestamp,
            imported: isImported,
          });
        }

        const recapMessages = detectRecapMessages(
          previousRulesState,
          event.rulesState
        );
        for (const recapMessage of recapMessages) {
          addEntry({
            turnNumber: currentTurn,
            kind: "recap",
            message: withSeatRefs(recapMessage, state.players),
            actorId: event.playerId,
            eventType: event.type,
            timestamp: eventTimestamp,
            imported: isImported,
          });
        }

        previousRulesState = event.rulesState;
        break;
      }
      case "set-scoreboards": {
        break;
      }
      case "set-current-player": {
        if (event.player !== currentPlayer) {
          currentPlayer = event.player;
          if (currentPlayer) {
            currentTurn = currentTurn === 0 ? 1 : currentTurn + 1;
            addEntry({
              turnNumber: currentTurn,
              kind: "turn",
              message: phrase("{player}'s turn.", {
                player: getPlayerLabel(state, currentPlayer),
              }),
              actorId: currentPlayer,
              eventType: event.type,
              timestamp: eventTimestamp,
              imported: isImported,
            });
          } else {
            addEntry({
              turnNumber: currentTurn,
              kind: "system",
              message: phrase("Nobody's turn."),
              actorId: event.playerId,
              eventType: event.type,
              timestamp: eventTimestamp,
              imported: isImported,
            });
          }
        }
        break;
      }
      case "set-winner": {
        const ended = event.outcome ?? outcomeOfWinnerName(event.winner);
        const names = outcomeNames(ended).map((name) =>
          getPlayerLabel(state, name)
        );
        const player = names.join(", ");
        addEntry({
          turnNumber: currentTurn,
          kind: "winner",
          message:
            ended.kind === "won"
              ? phrase("Winner: {player}.", { player })
              : ended.kind === "lost"
                ? phrase("Loser: {player}.", { player })
                : phrase("No winner."),
          actorId: event.winner,
          eventType: event.type,
          timestamp: eventTimestamp,
          imported: isImported,
        });
        break;
      }
      case "fatal-error":
        addEntry({
          turnNumber: currentTurn,
          kind: "error",
          message: event.message,
          actorId: event.playerId,
          eventType: event.type,
          timestamp: eventTimestamp,
          imported: isImported,
        });
        break;
      default:
        break;
    }

    state = applyEvent(state, event);
  }
  flushActionGroup();

  return entries;
}

function normalizeCustomEntries(
  entries: GameLogEntry[]
): GameLogEntry[] | null {
  const normalized: GameLogEntry[] = [];
  for (const [index, entry] of entries.entries()) {
    const parsed = GameLogEntrySchema.safeParse({
      ...entry,
      index,
    });
    if (!parsed.success) {
      return null;
    }
    normalized.push(parsed.data);
  }
  return normalized;
}

export function buildDeterministicGameLog(
  initialState: GameState,
  events: GameEvent[],
  plugin?: GamePlugin,
  options?: {
    importedEventCount?: number;
    importedExecutedIntentCount?: number;
    executedIntents?: PersistedExecutedIntent[];
    viewerId?: string;
  }
): GameLogEntry[] {
  const importedEventCount = Math.max(
    0,
    Math.trunc(options?.importedEventCount ?? 0)
  );
  const importedExecutedIntentCount = Math.max(
    0,
    Math.trunc(options?.importedExecutedIntentCount ?? 0)
  );
  const executedIntents = options?.executedIntents ?? [];
  const genericEntries = buildGenericGameLog(
    initialState,
    events,
    importedEventCount,
    executedIntents,
    importedExecutedIntentCount,
    options?.viewerId
  );
  const customFormatter = plugin?.ruleModule.formatGameLog;
  if (!customFormatter) return genericEntries;

  try {
    const customEntries = customFormatter(
      initialState,
      events,
      genericEntries,
      {
        importedEventCount,
        importedExecutedIntentCount,
        executedIntents,
        viewerId: options?.viewerId,
      }
    );
    if (!customEntries) return genericEntries;
    const normalized = normalizeCustomEntries(customEntries);
    if (!normalized) {
      console.warn(
        "[Game Log] Invalid custom log entries for rulesId=%s; using generic formatter.",
        initialState.rulesId
      );
      return genericEntries;
    }
    return normalized;
  } catch (error) {
    console.warn(
      "[Game Log] Custom formatter failed for rulesId=%s; using generic formatter.",
      initialState.rulesId,
      error
    );
    return genericEntries;
  }
}

import { isOver } from "../../../shared/outcome.js";
import {
  createRandom,
  stringToSeed,
} from "../../../backend/src/util/random.js";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type {
  ClientIntent,
  GameEvent,
  GameState,
  Player,
} from "../../../shared/schemas.js";
import { loadAndValidateGameConfig } from "../../../backend/src/game-config.js";
import { GAME_PLUGINS } from "../../../backend/src/rules/registry.js";
import { legalIntentsForPlayer, stepIntent } from "./validate.js";
import { applyEvent } from "../../../backend/src/event-application.js";
import { buildDeterministicGameLog } from "../../../backend/src/game-log.js";
import { describeLifecycle } from "../../../shared/lifecycle.js";
import { runDeterministicShuffleTests } from "./deterministic-shuffle.js";
import { runLegalIntentIsolationTests } from "./legal-intent-isolation.js";
import {
  assertEngineEventPayloads,
  assertGlobalStateInvariants,
} from "./invariants.js";

import { ScenarioSchema, type Scenario } from "./scenario-schema.js";
import "../../../backend/src/game-data-fs.js";
import { english, isPhrase } from "../../../shared/phrase.js";

type ScenarioExpect = Scenario["expect"];
type ScenarioEventExpect = NonNullable<
  Scenario["intents"]
>[number]["expectEvents"];
type ScenarioLogExpect = Scenario["expectLog"];
type ScenarioPlayer = NonNullable<Scenario["players"]>[number];

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, "../../..");
const scenariosDir = path.join(repoRoot, "test/integration/scenarios");

function loadScenario(filePath: string): Scenario {
  const raw = fs.readFileSync(filePath, "utf8");
  const parsed = ScenarioSchema.safeParse(JSON.parse(raw));
  if (!parsed.success) throw new Error(`${filePath}: ${parsed.error.message}`);
  return parsed.data;
}

function normalizePlayers(
  players: ScenarioPlayer[] | undefined
): Player[] | undefined {
  if (!players) return undefined;
  return players.map((player) => ({
    id: player.id,
    name: player.name ?? player.id,
    bot: player.bot ?? false,
  }));
}

function applyEvents(state: GameState, events: GameEvent[]): GameState {
  let nextState = state;
  for (const event of events) {
    try {
      nextState = applyEvent(nextState, event);
    } catch (err) {
      if (event.type === "move-cards") {
        const fromPile = nextState.piles[event.fromPileId];
        console.error(
          `[integration] applyEvent failed for move-cards from ${event.fromPileId} to ${event.toPileId}`
        );
        console.error(`[integration] cardIds=${JSON.stringify(event.cardIds)}`);
        console.error(
          `[integration] fromPile.cards=${JSON.stringify(fromPile?.cardIds ?? [])}`
        );
      }
      throw err;
    }
  }
  return nextState;
}

function assertIntentEventExpectations(
  label: string,
  index: number,
  events: GameEvent[],
  expectEvents?: ScenarioEventExpect
) {
  if (!expectEvents) return;

  const eventTypes = events.map((event) => event.type);
  const eventTypeCounts = new Map<string, number>();
  for (const eventType of eventTypes) {
    eventTypeCounts.set(eventType, (eventTypeCounts.get(eventType) ?? 0) + 1);
  }

  for (const eventType of expectEvents.includeTypes ?? []) {
    assert.ok(
      eventTypeCounts.has(eventType),
      `[integration] ${label}: intent ${index} expected event type '${eventType}', got [${eventTypes.join(", ")}]`
    );
  }

  for (const eventType of expectEvents.excludeTypes ?? []) {
    assert.ok(
      !eventTypeCounts.has(eventType),
      `[integration] ${label}: intent ${index} expected no event type '${eventType}', got [${eventTypes.join(", ")}]`
    );
  }

  if (expectEvents.exactTypes) {
    const expectedSorted = [...expectEvents.exactTypes].sort();
    const actualSorted = [...eventTypes].sort();
    assert.deepStrictEqual(
      actualSorted,
      expectedSorted,
      `[integration] ${label}: intent ${index} exact event types mismatch`
    );
  }

  for (const [eventType, minCount] of Object.entries(
    expectEvents.minCounts ?? {}
  )) {
    assert.ok(
      (eventTypeCounts.get(eventType) ?? 0) >= minCount,
      `[integration] ${label}: intent ${index} expected at least ${minCount} '${eventType}' event(s), got ${eventTypeCounts.get(eventType) ?? 0}`
    );
  }

  for (const [eventType, maxCount] of Object.entries(
    expectEvents.maxCounts ?? {}
  )) {
    assert.ok(
      (eventTypeCounts.get(eventType) ?? 0) <= maxCount,
      `[integration] ${label}: intent ${index} expected at most ${maxCount} '${eventType}' event(s), got ${eventTypeCounts.get(eventType) ?? 0}`
    );
  }
}

/** The value with every phrase in it read in English, as scenarios are written. */
function inEnglish(value: unknown): unknown {
  if (isPhrase(value)) return english(value);
  if (Array.isArray(value)) return value.map(inEnglish);
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, inEnglish(item)])
    );
  }
  return value;
}

function assertExpectations(state: GameState, expect?: ScenarioExpect) {
  if (!expect) return;

  if (expect.dealNumber !== undefined) {
    const rulesState = state.rulesState as { dealNumber?: number } | null;
    assert.equal(
      rulesState?.dealNumber,
      expect.dealNumber,
      "dealNumber mismatch"
    );
  }
  if (expect.winner !== undefined) {
    assert.equal(state.winner, expect.winner, "winner mismatch");
  }

  if (expect.currentPlayer !== undefined) {
    assert.equal(
      state.currentPlayer,
      expect.currentPlayer,
      "currentPlayer mismatch"
    );
  }

  if (expect.actions !== undefined) {
    assert.deepStrictEqual(
      inEnglish(state.actions),
      inEnglish(expect.actions),
      "actions mismatch"
    );
  }

  if (expect.scoreboards !== undefined) {
    assert.deepStrictEqual(
      inEnglish(state.scoreboards),
      inEnglish(expect.scoreboards),
      "scoreboards mismatch"
    );
  }

  if (expect.rulesState !== undefined) {
    let actualRulesState = state.rulesState;
    if (
      typeof actualRulesState === "object" &&
      actualRulesState !== null &&
      typeof expect.rulesState === "object" &&
      expect.rulesState !== null
    ) {
      const expectedRS = expect.rulesState as Record<string, unknown>;
      const actualRS = actualRulesState as Record<string, unknown>;
      // If the expectation doesn't explicitly check recap, ignore it.
      // Recap is managed centrally now, not per-game.
      const filteredRS = { ...actualRS };
      if (!("recap" in expectedRS) && "recap" in filteredRS) {
        delete filteredRS.recap;
      }
      actualRulesState = filteredRS;
    }
    assert.deepStrictEqual(
      inEnglish(actualRulesState),
      inEnglish(expect.rulesState),
      "rulesState mismatch"
    );
  }

  if (expect.cardVisuals !== undefined) {
    assert.deepStrictEqual(
      state.cardVisuals,
      expect.cardVisuals,
      "cardVisuals mismatch"
    );
  }

  if (expect.pileProperties !== undefined) {
    const pileProperties = state.pileProperties ?? {};
    for (const [pileId, expectedProps] of Object.entries(
      expect.pileProperties
    )) {
      const actualProps = pileProperties[pileId];
      assert.ok(actualProps, `pileProperties missing for '${pileId}'`);
      if (expectedProps.layout !== undefined) {
        assert.equal(
          actualProps.layout,
          expectedProps.layout,
          `pileProperties '${pileId}' layout mismatch`
        );
      }
      if (expectedProps.label !== undefined) {
        assert.equal(
          actualProps.label === undefined
            ? undefined
            : english(actualProps.label),
          expectedProps.label,
          `pileProperties '${pileId}' label mismatch`
        );
      }
      if (expectedProps.caption !== undefined) {
        assert.equal(
          actualProps.caption === undefined
            ? undefined
            : english(actualProps.caption),
          expectedProps.caption,
          `pileProperties '${pileId}' caption mismatch`
        );
      }
      if (expectedProps.isHand !== undefined) {
        assert.equal(
          actualProps.isHand,
          expectedProps.isHand,
          `pileProperties '${pileId}' isHand mismatch`
        );
      }
    }
  }

  if (expect.piles !== undefined) {
    for (const [pileId, pileExpectation] of Object.entries(expect.piles)) {
      const pile = state.piles[pileId];
      assert.ok(pile, `pile '${pileId}' missing`);

      if (pileExpectation.cardIds !== undefined) {
        assert.deepStrictEqual(
          pile.cardIds,
          pileExpectation.cardIds,
          `pile '${pileId}' cardIds mismatch`
        );
      }

      if (pileExpectation.size !== undefined) {
        assert.equal(
          pile.cardIds.length,
          pileExpectation.size,
          `pile '${pileId}' size mismatch`
        );
      }

      if (pileExpectation.minSize !== undefined) {
        assert.ok(
          pile.cardIds.length >= pileExpectation.minSize,
          `pile '${pileId}' expected minSize ${pileExpectation.minSize}, got ${pile.cardIds.length}`
        );
      }

      if (pileExpectation.visibility !== undefined) {
        assert.equal(
          pile.visibility,
          pileExpectation.visibility,
          `pile '${pileId}' visibility mismatch`
        );
      }
    }
  }
}

function assertLogExpectations(
  label: string,
  initialState: GameState,
  events: GameEvent[],
  expectLog?: ScenarioLogExpect
) {
  if (!expectLog) return;

  const plugin = GAME_PLUGINS[initialState.rulesId];
  const entries = buildDeterministicGameLog(initialState, events, plugin);
  const messages = entries.map((entry) => english(entry.message));

  if (typeof expectLog.minEntries === "number") {
    assert.ok(
      entries.length >= expectLog.minEntries,
      `[integration] ${label}: expected at least ${expectLog.minEntries} log entries, got ${entries.length}`
    );
  }

  for (const needle of expectLog.contains ?? []) {
    assert.ok(
      messages.some((message) => message.includes(needle)),
      `[integration] ${label}: expected log to contain "${needle}".\nActual log:\n${messages.join("\n")}`
    );
  }

  for (const needle of expectLog.excludes ?? []) {
    assert.ok(
      !messages.some((message) => message.includes(needle)),
      `[integration] ${label}: expected log to exclude "${needle}".\nActual log:\n${messages.join("\n")}`
    );
  }
}

function isBetweenRoundsState(state: GameState): boolean {
  if (isOver(state)) return false;
  if (!state.rulesState || typeof state.rulesState !== "object") return false;

  const rulesState = state.rulesState as Record<string, unknown>;
  if (rulesState.hasDealt !== false) return false;

  const getFiniteNumber = (value: unknown): number | null =>
    typeof value === "number" && Number.isFinite(value) ? value : null;

  const dealNumber = getFiniteNumber(rulesState.dealNumber);
  const roundNumber = getFiniteNumber(rulesState.roundNumber);
  const handNumber = getFiniteNumber(rulesState.handNumber);
  const resultText =
    typeof rulesState.result === "string" ? rulesState.result.trim() : "";

  const hasProgressed =
    (dealNumber !== null && dealNumber > 0) ||
    (roundNumber !== null && roundNumber > 1) ||
    (handNumber !== null && handNumber > 1) ||
    resultText.length > 0;
  return hasProgressed;
}

function assertNoPrematureRoundGatherOnTransition(
  label: string,
  prevState: GameState,
  nextState: GameState,
  events: GameEvent[],
  stepLabel: string
) {
  if (!isBetweenRoundsState(nextState)) return;
  if (isOver(prevState) || isOver(nextState)) return;

  const prevRulesState =
    prevState.rulesState && typeof prevState.rulesState === "object"
      ? (prevState.rulesState as Record<string, unknown>)
      : null;
  if (!prevRulesState || prevRulesState.hasDealt !== true) return;

  const moveToDeckEvents = events.filter(
    (event): event is Extract<GameEvent, { type: "move-cards" }> =>
      event.type === "move-cards" && event.toPileId === "deck"
  );
  if (moveToDeckEvents.length === 0) return;

  const distinctFromPiles = new Set(
    moveToDeckEvents.map((event) => event.fromPileId)
  );
  const hasLargeNonTrickMove = moveToDeckEvents.some(
    (event) =>
      event.cardIds.length >= 20 &&
      event.fromPileId !== "table" &&
      event.fromPileId !== "trick"
  );

  assert.ok(
    distinctFromPiles.size < 2 && !hasLargeNonTrickMove,
    `[integration] ${label}: deferred round reset invariant failed. Between-round transition appears to gather cards into deck before start-game. (at ${stepLabel})`
  );
}

function initializeScenarioState(scenario: Scenario) {
  let state = loadAndValidateGameConfig(scenario.rulesId, scenario.seed);
  const gameId = scenario.gameId ?? `${scenario.rulesId}-integration`;
  state = { ...state, gameId };

  const normalizedPlayers = normalizePlayers(scenario.players);
  if (normalizedPlayers) {
    state = { ...state, players: normalizedPlayers };
  }

  if (
    scenario.initialRulesState &&
    typeof scenario.initialRulesState === "object" &&
    !Array.isArray(scenario.initialRulesState)
  ) {
    const baseRulesState =
      state.rulesState && typeof state.rulesState === "object"
        ? (state.rulesState as Record<string, unknown>)
        : {};
    state = {
      ...state,
      rulesState: {
        ...baseRulesState,
        ...(scenario.initialRulesState as Record<string, unknown>),
      },
    };
  }

  return { state, gameId };
}

async function runScriptedScenario(label: string, scenario: Scenario) {
  const { state: initialState, gameId } = initializeScenarioState(scenario);
  let state = initialState;
  const events: GameEvent[] = [];
  const intents = scenario.intents ?? [];

  assertGlobalStateInvariants(
    state,
    events,
    legalIntentsForPlayer,
    `${label}: initial state`
  );

  for (let index = 0; index < intents.length; index += 1) {
    const intent = intents[index];
    const intentWithGameId = { ...intent, gameId } as ClientIntent;

    if (
      typeof (intentWithGameId as { playerId?: unknown }).playerId !== "string"
    ) {
      throw new Error(
        `[integration] ${label}: intent ${index} missing playerId`
      );
    }
    const actingPlayerId = (intentWithGameId as { playerId: string }).playerId;
    const probeCount = Math.max(
      0,
      Math.floor(
        (intent as { probeLegalIntents?: number }).probeLegalIntents ?? 0
      )
    );
    for (let probeIndex = 0; probeIndex < probeCount; probeIndex += 1) {
      legalIntentsForPlayer(state, events, actingPlayerId);
    }

    const result = await stepIntent(state, events, intentWithGameId);
    if (!result.valid) {
      if (intent.expectedError) {
        if (
          result.reason != null &&
          english(result.reason).includes(intent.expectedError)
        ) {
          assertIntentEventExpectations(
            label,
            index,
            result.engineEvents,
            intent.expectEvents
          );
          assertEngineEventPayloads(
            result.engineEvents,
            `${label}: intent ${index} (expected error)`
          );
          // Expected failure, continue to next intent (but this intent didn't change state)
          continue;
        } else {
          throw new Error(
            `[integration] ${label}: intent ${index} failed as expected but with wrong reason. Expected: "${intent.expectedError}", Got: "${result.reason == null ? "" : english(result.reason)}"`
          );
        }
      }
      throw new Error(
        `[integration] ${label}: intent ${index} invalid: ${result.reason == null ? "unknown" : english(result.reason)}`
      );
    } else if (intent.expectedError) {
      throw new Error(
        `[integration] ${label}: intent ${index} succeeded but was expected to fail with "${intent.expectedError}"`
      );
    }

    assertIntentEventExpectations(
      label,
      index,
      result.engineEvents,
      intent.expectEvents
    );
    assertEngineEventPayloads(result.engineEvents, `${label}: intent ${index}`);

    for (const event of result.engineEvents) {
      events.push(event);
    }

    const previousState = state;
    state = result.state;
    assertNoPrematureRoundGatherOnTransition(
      label,
      previousState,
      state,
      result.engineEvents,
      `scripted intent ${index}`
    );
    assertGlobalStateInvariants(
      state,
      events,
      legalIntentsForPlayer,
      `${label}: scripted intent ${index}`
    );
  }

  assert.deepStrictEqual(
    applyEvents(
      structuredClone(initialState),
      JSON.parse(JSON.stringify(events)) as GameEvent[]
    ),
    state,
    `[integration] ${label}: serialized event replay differs from live state`
  );
  assertExpectations(state, scenario.expect);
  assertLogExpectations(label, initialState, events, scenario.expectLog);
  console.log(`[integration] ${label}: ok`);
}

async function runAutoScenario(label: string, scenario: Scenario) {
  const { state: initialState } = initializeScenarioState(scenario);
  let state = initialState;
  const events: GameEvent[] = [];
  const auto = scenario.auto;
  assert.ok(auto, "Auto scenario requires settings");
  const maxMoves = auto.maxMoves ?? 5000;
  const logEvery = auto.logEvery ?? 0;
  const stopWhen = auto.stopWhen;
  let stopReached = false;
  const random = createRandom(stringToSeed(scenario.seed));

  assertGlobalStateInvariants(
    state,
    events,
    legalIntentsForPlayer,
    `${label}: initial state`
  );

  for (let index = 0; index < maxMoves; index += 1) {
    if (isOver(state)) break;

    const currentPlayer = state.currentPlayer ?? state.players[0]?.id;
    if (!currentPlayer) {
      throw new Error(`[integration] ${label}: no current player available`);
    }

    const legalIntents = legalIntentsForPlayer(state, events, currentPlayer);
    if (legalIntents.length === 0) {
      throw new Error(
        `[integration] ${label}: no legal intents for player ${currentPlayer} at step ${index}`
      );
    }

    const chosen =
      legalIntents[
        auto.policy === "seeded"
          ? Math.floor(random() * legalIntents.length)
          : 0
      ];
    const intentWithGameId = {
      ...chosen,
      gameId: state.gameId,
    } as ClientIntent;

    if (intentWithGameId.type === "move") {
      const fromPile = state.piles[intentWithGameId.fromPileId];
      const cardIds =
        intentWithGameId.cardIds ??
        (intentWithGameId.cardId !== undefined
          ? [intentWithGameId.cardId]
          : []);

      if (!fromPile || cardIds.length === 0) {
        const rulesState = state.rulesState as {
          play?: { turnSeat?: string };
        } | null;
        const turnSeat = rulesState?.play?.turnSeat ?? null;
        throw new Error(
          `[integration] ${label}: auto intent card missing at step ${index}\n` +
            `player=${currentPlayer} turnSeat=${turnSeat}\n` +
            `fromPile=${intentWithGameId.fromPileId} cardId=${intentWithGameId.cardId} cardIds=${JSON.stringify(intentWithGameId.cardIds)}\n` +
            `pileCards=${JSON.stringify(fromPile?.cardIds ?? [])}`
        );
      }

      for (const cardId of cardIds) {
        if (!fromPile.cardIds.includes(cardId)) {
          const rulesState = state.rulesState as {
            play?: { turnSeat?: string };
          } | null;
          const turnSeat = rulesState?.play?.turnSeat ?? null;
          throw new Error(
            `[integration] ${label}: auto intent card missing at step ${index}\n` +
              `player=${currentPlayer} turnSeat=${turnSeat}\n` +
              `fromPile=${intentWithGameId.fromPileId} cardId=${cardId}\n` +
              `pileCards=${JSON.stringify(fromPile?.cardIds ?? [])}`
          );
        }
      }
    }

    if (logEvery > 0 && index % logEvery === 0) {
      console.log(
        `[integration] ${label}: step ${index} player ${currentPlayer} intent ${intentWithGameId.type}`
      );
    }

    const result = await stepIntent(state, events, intentWithGameId);
    if (!result.valid) {
      throw new Error(
        `[integration] ${label}: auto intent invalid at step ${index}: ${result.reason == null ? "unknown" : english(result.reason)}`
      );
    }
    assertEngineEventPayloads(
      result.engineEvents,
      `${label}: auto step ${index}`
    );

    for (const event of result.engineEvents) {
      events.push(event);
    }

    const previousState = state;
    state = result.state;
    assertNoPrematureRoundGatherOnTransition(
      label,
      previousState,
      state,
      result.engineEvents,
      `auto step ${index}`
    );
    assertGlobalStateInvariants(
      state,
      events,
      legalIntentsForPlayer,
      `${label}: auto step ${index}`
    );

    if (stopWhen?.awaitingNextDeal && describeLifecycle(state).awaitingStart) {
      stopReached = true;
      break;
    }
    if (stopWhen?.dealNumberAtLeast !== undefined) {
      const rulesState = state.rulesState as { dealNumber?: number } | null;
      const dealNumber = rulesState?.dealNumber ?? 0;
      if (dealNumber >= stopWhen.dealNumberAtLeast) {
        stopReached = true;
        break;
      }
    }
  }

  if (!isOver(state) && !stopReached) {
    throw new Error(
      `[integration] ${label}: auto run exceeded ${maxMoves} moves without winner`
    );
  }
  if (stopWhen && !stopReached) {
    throw new Error(
      `[integration] ${label}: auto run exceeded ${maxMoves} moves without reaching stop condition`
    );
  }

  assert.deepStrictEqual(
    applyEvents(
      structuredClone(initialState),
      JSON.parse(JSON.stringify(events)) as GameEvent[]
    ),
    state,
    `[integration] ${label}: serialized event replay differs from live state`
  );
  assertExpectations(state, scenario.expect);
  assertLogExpectations(label, initialState, events, scenario.expectLog);
  console.log(
    `[integration] ${label}: ok${isOver(state) ? ` (winner ${state.winner ?? "none"})` : ""}`
  );
}

async function runScenario(filePath: string) {
  const scenario = loadScenario(filePath);
  const label = scenario.id ?? path.basename(filePath);
  const mode = scenario.mode ?? "scripted";

  if (mode === "auto") {
    await runAutoScenario(label, scenario);
  } else {
    await runScriptedScenario(label, scenario);
  }
}

function findScenariosRecursive(dir: string): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries) {
    const res = path.resolve(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...findScenariosRecursive(res));
    } else if (
      entry.isFile() &&
      entry.name.endsWith(".json") &&
      !entry.name.startsWith("_")
    ) {
      files.push(res);
    }
  }

  return files;
}

async function main() {
  const args = process.argv.slice(2);
  let files: string[] = [];

  if (args.length > 0) {
    for (const arg of args) {
      const fullPath = path.resolve(repoRoot, arg);
      if (fs.existsSync(fullPath)) {
        if (fs.statSync(fullPath).isDirectory()) {
          files.push(...findScenariosRecursive(fullPath));
        } else {
          files.push(fullPath);
        }
      } else {
        // Try relative to scenariosDir
        const fallbackPath = path.resolve(scenariosDir, arg);
        if (fs.existsSync(fallbackPath)) {
          if (fs.statSync(fallbackPath).isDirectory()) {
            files.push(...findScenariosRecursive(fallbackPath));
          } else {
            files.push(fallbackPath);
          }
        } else {
          throw new Error(`[integration] path not found: ${arg}`);
        }
      }
    }
  } else {
    if (!fs.existsSync(scenariosDir)) {
      throw new Error("[integration] scenarios directory not found");
    }
    files = findScenariosRecursive(scenariosDir);
  }

  files.sort();

  if (files.length === 0) {
    throw new Error("[integration] no scenarios found");
  }

  for (const file of files) loadScenario(file);
  // Named scenarios check only their own games, so one game's run stays short.
  const rulesIds =
    args.length > 0
      ? [
          ...new Set(
            files.map(
              (file) => path.relative(scenariosDir, file).split(path.sep)[0]
            )
          ),
        ].filter((rulesId) => GAME_PLUGINS[rulesId])
      : Object.keys(GAME_PLUGINS);
  await runDeterministicShuffleTests(rulesIds);
  await runLegalIntentIsolationTests(rulesIds);
  for (const file of files) {
    try {
      await runScenario(file);
    } catch (error) {
      throw new Error(
        `${file}: ${String(error)}\nReproduce: npm run test:integration -- ${path.relative(repoRoot, file)}`
      );
    }
  }
  console.log(`[integration] ${files.length} scenarios passed`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});

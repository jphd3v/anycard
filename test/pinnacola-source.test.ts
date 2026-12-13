/**
 * Pinnacola checked against the Italian Wikipedia article
 * (https://it.wikipedia.org/wiki/Pinnacola): every expected value comes from
 * its "Regole" and "Conteggio dei punti" sections.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { english } from "../shared/phrase.js";
import type { GameState } from "../shared/schemas.js";
import {
  build,
  goOut,
  move,
  pinnacola,
  poker,
  rules,
  type Position,
} from "./pinnacola-position.js";

const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { stepIntent } = await import("./integration/runner/validate.js");

const labels = (state: GameState, pileId: string) =>
  state.piles[pileId].cardIds.map((id) => state.cards[id].label!);

/**
 * Team A's score for a hand that ends on an empty stock, so no one closes:
 * South holds 3♣ 4♦ (10) and North 5♠ (5).
 */
async function blockedScore(melds: string[][]) {
  const state = await build({
    hands: { S: ["3♣", "4♦"], N: ["5♠"], W: ["K♠"], E: ["9♦"] },
    melds: { A: melds },
    discard: ["J♠"],
    deckSize: 0,
    turnPhase: "must-draw",
  });
  const result = await stepIntent(state, [], {
    type: "action",
    gameId: state.gameId,
    playerId: "S",
    action: "end-hand-blocked",
  });
  assert.ok(result.valid, JSON.stringify(result));
  return rules(result.state).teamScores.A;
}

test("Pinnacola: 'due mazzi di 54 carte'; 'Il mazziere distribuisce 13 carte' to each player and turns up the first card of the pozzo", async () => {
  const fresh: GameState = {
    ...loadAndValidateGameConfig("pinnacola", "PINNACOLA-SOURCE-1"),
    gameId: "pinnacola-source",
  };
  const started = await stepIntent(fresh, [], {
    type: "action",
    gameId: fresh.gameId,
    playerId: "S",
    action: "start-game",
  });
  assert.ok(started.valid);
  const state = started.state;
  assert.equal(Object.keys(state.cards).length, 108);
  assert.equal(
    Object.values(state.cards).filter((c) => c.rank === "JOKER").length,
    4
  );
  for (const seat of ["S", "W", "N", "E"]) {
    assert.equal(state.piles[`${seat}-hand`].cardIds.length, 13);
  }
  assert.equal(state.piles.discard.cardIds.length, 1);
  assert.equal(state.piles.deck.cardIds.length, 108 - 52 - 1);
});

test("Pinnacola card values: 'dal due al cinque valgono 5 punti', 'dal sei al Re 10', 'gli assi 15', 'le matte 25'; 'il giocatore che chiude ha diritto a 100 punti'", async () => {
  const after = await goOut({
    melds: { A: [pinnacola, poker] },
    N: ["2♦", "5♣", "6♦", "K♠", "A♣", "JOKER"],
    E: ["4♣"],
  });
  // (55 + 40) x 2 + poker 80 + closing 100 - North's 5+5+10+10+15+25
  assert.equal(rules(after).teamScores.A, 300);
});

test("Pinnacola: 'Un giocatore ha l'obbligo di calare almeno una pinnacola e un poker prima di poter chiudere'", async () => {
  for (const melds of [[pinnacola], [poker], [pinnacola.slice(0, 6), poker]]) {
    const state = await build({ hands: { S: ["K♥"] }, melds: { A: melds } });
    const result = await move(state, "S-hand", "discard", ["K♥"]);
    assert.equal(result.valid, false, JSON.stringify(melds));
    assert.match(english(result.reason), /pinnacola and a poker/);
  }
});

test("Pinnacola: a partner's pinnacola and poker let a player close, as partners share their melds", async () => {
  const after = await goOut({ melds: { A: [pinnacola, poker] } });
  assert.equal(rules(after).phase, "dealing");
});

test("Pinnacola: 'una scala di almeno sette carte (senza jolly) è definita come pinnacola'; 'se c'è pinnacola pulita, tutti i punteggi delle carte valgono il doppio'", async () => {
  // Six hearts 3-8 are 45; with the 9 the run is a pinnacola: 55 doubled.
  assert.equal(await blockedScore([pinnacola.slice(0, 6)]), 45 - 15);
  assert.equal(await blockedScore([pinnacola]), 110 - 15);
  assert.equal(
    await blockedScore([pinnacola, ["Q♣", "Q♦", "Q♥"]]),
    (55 + 30) * 2 - 15
  );
});

test("Pinnacola: a 'poker' is four cards of one rank in four suits 'senza jolly'; three kings and a joker earn no bonus", async () => {
  assert.equal(await blockedScore([["K♣", "K♦", "K♥", "JOKER"]]), 55 - 15);
  assert.equal(await blockedScore([poker]), 40 + 80 - 15);
});

test("Pinnacola: 'poker ... di carte da 5 punti vale 40 punti', twos included", async () => {
  assert.equal(await blockedScore([["2♣", "2♦", "2♥", "2♠"]]), 20 + 40 - 15);
});

test("Pinnacola: a tris is 'tre carte di ugual valore ma tre semi diversi'", async () => {
  const state = await build({ hands: { S: ["7♥", "7♥", "7♠", "9♣", "4♦"] } });
  const result = await move(state, "S-hand", "A-meld-0", ["7♥", "7♥", "7♠"]);
  assert.equal(result.valid, false);
  assert.match(english(result.reason), /two cards of the same suit/);
});

test("Pinnacola: a scala is a sequence, so it can't hold a rank twice", async () => {
  const state = await build({
    hands: { S: ["5♥", "6♥", "6♥", "7♥", "9♣", "4♦"] },
  });
  const result = await move(state, "S-hand", "A-meld-0", [
    "5♥",
    "6♥",
    "6♥",
    "7♥",
  ]);
  assert.equal(result.valid, false);
  assert.match(english(result.reason), /two cards of the same rank/);
});

for (const run of [
  ["A♥", "2♥", "3♥"],
  ["Q♥", "K♥", "A♥"],
]) {
  test(`Pinnacola: a scala runs 'da Asso ad Asso', so the ace may end it low or high (${run.join(" ")})`, async () => {
    const state = await build({ hands: { S: [...run, "9♣", "4♦"] } });
    const result = await move(state, "S-hand", "A-meld-0", run);
    assert.ok(result.valid, JSON.stringify(result));
  });
}

test("Pinnacola: scale and tris 'possono essere composte anche da Jolly'", async () => {
  const position: Position = {
    hands: { S: ["5♣", "JOKER", "7♣", "Q♦", "Q♠", "JOKER", "9♣", "4♦"] },
  };
  const run = await move(await build(position), "S-hand", "A-meld-0", [
    "5♣",
    "JOKER",
    "7♣",
  ]);
  assert.ok(run.valid, JSON.stringify(run));
  const set = await move(run.state, "S-hand", "A-meld-1", [
    "Q♦",
    "Q♠",
    "JOKER",
  ]);
  assert.ok(set.valid, JSON.stringify(set));
});

test("Pinnacola: 'pescare dal pozzo una carta, con l'obbligo di giocarla aggiungendo alla mano tutte le carte scartate successivamente'", async () => {
  const state = await build({
    hands: { S: ["Q♣", "Q♥", "3♦", "7♠", "6♥", "7♥"] },
    discard: ["4♣", "Q♦", "9♠", "5♥"],
    turnPhase: "must-draw",
  });
  const taken = await move(state, "discard", "S-hand", ["Q♦"]);
  assert.ok(taken.valid, JSON.stringify(taken));
  assert.deepEqual(labels(taken.state, "discard"), ["4♣"]);
  assert.equal(taken.state.piles["S-hand"].cardIds.length, 9);
  const skipped = await move(taken.state, "S-hand", "discard", ["3♦"]);
  assert.equal(skipped.valid, false);
  const otherMeld = await move(taken.state, "S-hand", "A-meld-0", [
    "5♥",
    "6♥",
    "7♥",
  ]);
  assert.equal(otherMeld.valid, false);
  assert.match(english(otherMeld.reason), /You must meld Q/);
  const played = await move(taken.state, "S-hand", "A-meld-0", [
    "Q♣",
    "Q♥",
    "Q♦",
  ]);
  assert.ok(played.valid, JSON.stringify(played));
});

test("Pinnacola: 'È possibile sostituire i jolly in gioco, anche degli avversari, con l'obbligo di rigiocarli subito'", async () => {
  const state = await build({
    hands: { S: ["6♣", "9♦", "4♠"] },
    melds: { A: [["Q♣", "Q♦", "Q♥"]], B: [["5♣", "JOKER", "7♣"]] },
  });
  const swapped = await move(state, "S-hand", "B-meld-0", ["6♣"]);
  assert.ok(swapped.valid, JSON.stringify(swapped));
  assert.deepEqual(labels(swapped.state, "B-meld-0").sort(), [
    "5♣",
    "6♣",
    "7♣",
  ]);
  assert.ok(labels(swapped.state, "S-hand").includes("JOKER"));
  assert.equal(rules(swapped.state).turnPhase, "must-reuse-joker");
  const early = await move(swapped.state, "S-hand", "discard", ["9♦"]);
  assert.equal(early.valid, false);
  const reused = await move(swapped.state, "S-hand", "A-meld-0", ["JOKER"]);
  assert.ok(reused.valid, JSON.stringify(reused));
  assert.equal(rules(reused.state).turnPhase, "play-or-discard");
});

test("Pinnacola: an opponents' joker that couldn't be played again at once stays put", async () => {
  const state = await build({
    hands: { S: ["6♣", "9♦", "4♠"] },
    melds: { B: [["5♣", "JOKER", "7♣"]] },
  });
  const result = await move(state, "S-hand", "B-meld-0", ["6♣"]);
  assert.equal(result.valid, false);
});

test("Pinnacola: no other card goes onto the opponents' melds", async () => {
  const state = await build({
    hands: { S: ["8♣", "9♦", "4♠"] },
    melds: { B: [["5♣", "6♣", "7♣"]] },
  });
  const result = await move(state, "S-hand", "B-meld-0", ["8♣"]);
  assert.equal(result.valid, false);
});

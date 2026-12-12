import { test } from "node:test";
import assert from "node:assert/strict";
import { english } from "../shared/phrase.js";
import {
  calculateDealScore,
  honoursHeld,
} from "../backend/src/rules/impl/bridge.js";

type RulesState = Parameters<typeof calculateDealScore>[0];
type Strain = "clubs" | "diamonds" | "hearts" | "spades" | "no-trump";

interface Deal {
  level: number;
  strain: Strain;
  declarer?: "N" | "E";
  tricks: number;
  doubled?: boolean;
  redoubled?: boolean;
  honours?: { seat: string; points: number };
  standing?: Partial<RulesState>;
}

/** Scores one finished hand and returns the rubber standing after it. */
function score(deal: Deal) {
  const declarer = deal.declarer ?? "N";
  const side = declarer === "N" ? "NS" : "EW";
  const state = {
    dealNumber: 1,
    contract: {
      level: deal.level,
      trumpSuit: deal.strain,
      declarer,
      declarerSide: side,
      targetTricks: deal.level + 6,
      doubled: deal.doubled ?? false,
      redoubled: deal.redoubled ?? false,
      honours: deal.honours ?? null,
    },
    tricksNS: side === "NS" ? deal.tricks : 13 - deal.tricks,
    tricksEW: side === "EW" ? deal.tricks : 13 - deal.tricks,
    aboveNS: 0,
    belowNS: 0,
    aboveEW: 0,
    belowEW: 0,
    belowTotalNS: 0,
    belowTotalEW: 0,
    gamesNS: 0,
    gamesEW: 0,
    rubberFinished: false,
    result: null,
    ...deal.standing,
  } as RulesState;
  const summary = english(calculateDealScore(state));
  return { ...state, summary };
}

const vulnerableNS = { gamesNS: 1 };

test("Tricks bid and made score 20 in minors, 30 in majors, 40 then 30 in no trump", () => {
  assert.equal(score({ level: 2, strain: "clubs", tricks: 8 }).belowNS, 40);
  assert.equal(score({ level: 3, strain: "diamonds", tricks: 9 }).belowNS, 60);
  assert.equal(score({ level: 2, strain: "hearts", tricks: 8 }).belowNS, 60);
  assert.equal(score({ level: 1, strain: "spades", tricks: 7 }).belowNS, 30);
  assert.equal(score({ level: 1, strain: "no-trump", tricks: 7 }).belowNS, 40);
  assert.equal(score({ level: 2, strain: "no-trump", tricks: 8 }).belowNS, 70);
  const made = score({ level: 2, strain: "hearts", tricks: 8 });
  assert.equal(made.aboveNS, 0);
  assert.equal(made.belowEW, 0);
  assert.equal(
    made.summary,
    "Hand 1: N bid 2♥️ and took 8 of 13 tricks. Contract made."
  );
});

test("East-West's made contract scores on their side", () => {
  const made = score({ level: 2, strain: "spades", declarer: "E", tricks: 8 });
  assert.equal(made.belowEW, 60);
  assert.equal(made.belowNS, 0);
});

test("Undoubled overtricks score their trick value above the line", () => {
  const minor = score({ level: 1, strain: "diamonds", tricks: 9 });
  assert.equal(minor.belowNS, 20);
  assert.equal(minor.aboveNS, 40);
  assert.equal(
    minor.summary,
    "Hand 1: N bid 1♦️ and took 9 of 13 tricks. Contract made with 2 overtricks."
  );
  const notrump = score({ level: 1, strain: "no-trump", tricks: 8 });
  assert.equal(notrump.aboveNS, 30);
  assert.match(notrump.summary, /made with 1 overtrick\.$/);
  const vulnerable = score({
    level: 2,
    strain: "spades",
    tricks: 9,
    standing: vulnerableNS,
  });
  assert.equal(vulnerable.aboveNS, 30, "vulnerability does not change them");
});

test("Doubling multiplies trick values by two, redoubling by four", () => {
  const doubled = score({
    level: 1,
    strain: "hearts",
    tricks: 7,
    doubled: true,
  });
  assert.equal(doubled.belowNS, 60);
  const redoubled = score({
    level: 1,
    strain: "clubs",
    tricks: 7,
    doubled: true,
    redoubled: true,
  });
  assert.equal(redoubled.belowNS, 80);
  assert.match(redoubled.summary, /bid 1♣️ redoubled and took 7/);
});

test("A made doubled contract earns 50 for the insult, redoubled 100", () => {
  assert.equal(
    score({ level: 1, strain: "clubs", tricks: 7, doubled: true }).aboveNS,
    50
  );
  assert.equal(
    score({ level: 1, strain: "clubs", tricks: 7, redoubled: true }).aboveNS,
    100
  );
});

test("Doubled overtricks score 100 each, 200 vulnerable; redoubled 200 and 400", () => {
  const cases: Array<[Partial<Deal>, number]> = [
    [{ doubled: true }, 2 * 100 + 50],
    [{ doubled: true, standing: vulnerableNS }, 2 * 200 + 50],
    [{ redoubled: true }, 2 * 200 + 100],
    [{ redoubled: true, standing: vulnerableNS }, 2 * 400 + 100],
  ];
  for (const [deal, above] of cases) {
    const scored = score({ level: 1, strain: "clubs", tricks: 9, ...deal });
    assert.equal(scored.aboveNS, above, JSON.stringify(deal));
  }
});

test("A bid and made slam earns 500 or 1000, 750 or 1500 vulnerable", () => {
  const small = score({ level: 6, strain: "spades", tricks: 12 });
  assert.equal(small.aboveNS, 500);
  assert.equal(small.gamesNS, 1);
  const smallOver = score({ level: 6, strain: "clubs", tricks: 13 });
  assert.equal(smallOver.aboveNS, 500 + 20);
  assert.equal(
    score({
      level: 6,
      strain: "hearts",
      tricks: 12,
      standing: { gamesNS: 1, gamesEW: 1 },
    }).aboveNS,
    750 + 500,
    "the slam also wins the rubber 2-1"
  );
  const grand = score({ level: 7, strain: "no-trump", tricks: 13 });
  assert.equal(grand.belowNS, 0, "220 below the line makes game");
  assert.equal(grand.aboveNS, 1000);
  assert.equal(
    score({
      level: 7,
      strain: "diamonds",
      tricks: 13,
      standing: { gamesNS: 1, gamesEW: 1 },
    }).aboveNS,
    1500 + 500
  );
});

test("Twelve tricks in a contract below six earn no slam bonus", () => {
  const scored = score({ level: 4, strain: "spades", tricks: 12 });
  assert.equal(scored.aboveNS, 2 * 30);
});

test("100 below the line wins a game and makes the side vulnerable; the opponents' partscore no longer counts towards the next game but stays in both totals", () => {
  const partscore = score({
    level: 2,
    strain: "hearts",
    tricks: 8,
    standing: { belowNS: 40, belowEW: 70, belowTotalNS: 40, belowTotalEW: 70 },
  });
  assert.equal(partscore.gamesNS, 1);
  assert.equal(partscore.belowNS, 0);
  assert.equal(partscore.belowEW, 0);
  assert.equal(partscore.belowTotalNS, 100);
  assert.equal(partscore.belowTotalEW, 70);
  const short = score({
    level: 1,
    strain: "clubs",
    tricks: 7,
    standing: { belowNS: 60, belowEW: 70, belowTotalNS: 60, belowTotalEW: 70 },
  });
  assert.equal(short.gamesNS, 0);
  assert.equal(short.belowNS, 80);
  assert.equal(short.belowEW, 70);
  assert.equal(short.belowTotalNS, 80);
  const game = score({ level: 3, strain: "no-trump", tricks: 9 });
  assert.equal(game.gamesNS, 1);
  assert.equal(game.belowTotalNS, 100);
  assert.equal(game.rubberFinished, false);
  const eastWest = score({
    level: 4,
    strain: "hearts",
    declarer: "E",
    tricks: 10,
    standing: { belowNS: 90, belowTotalNS: 90 },
  });
  assert.equal(eastWest.gamesEW, 1);
  assert.equal(eastWest.belowNS, 0);
  assert.equal(eastWest.belowTotalNS, 90);
  assert.equal(eastWest.belowTotalEW, 120);
});

test("Undoubled undertricks give the defenders 50 each, 100 vulnerable", () => {
  const down = score({ level: 4, strain: "spades", tricks: 7 });
  assert.equal(down.aboveEW, 150);
  assert.equal(down.aboveNS, 0);
  assert.equal(
    down.summary,
    "Hand 1: N bid 4♠️ and took 7 of 13 tricks. Contract failed: 3 tricks short."
  );
  assert.equal(
    score({ level: 4, strain: "spades", tricks: 8, standing: vulnerableNS })
      .aboveEW,
    200
  );
  const eastWest = score({
    level: 3,
    strain: "no-trump",
    declarer: "E",
    tricks: 8,
    standing: { gamesEW: 1 },
  });
  assert.equal(eastWest.aboveNS, 100);
  assert.match(eastWest.summary, /Contract failed: 1 trick short\.$/);
});

test("Doubled undertricks: 100, 300, 500, 800 not vulnerable; 200, 500, 800, 1100 vulnerable; redoubled twice that", () => {
  const ladder = (deal: Partial<Deal>) =>
    [1, 2, 3, 4].map(
      (down) =>
        score({ level: 7, strain: "clubs", tricks: 13 - down, ...deal }).aboveEW
    );
  assert.deepEqual(ladder({ doubled: true }), [100, 300, 500, 800]);
  assert.deepEqual(
    ladder({ doubled: true, standing: vulnerableNS }),
    [200, 500, 800, 1100]
  );
  assert.deepEqual(ladder({ redoubled: true }), [200, 600, 1000, 1600]);
  assert.deepEqual(
    ladder({ redoubled: true, standing: vulnerableNS }),
    [400, 1000, 1600, 2200]
  );
});

test("Only the declaring side's games make it vulnerable", () => {
  assert.equal(
    score({
      level: 2,
      strain: "clubs",
      tricks: 7,
      standing: { gamesEW: 1 },
    }).aboveEW,
    50
  );
});

test("The second game ends the rubber: 700 for 2-0, 500 for 2-1", () => {
  const twoNil = score({
    level: 4,
    strain: "hearts",
    tricks: 10,
    standing: { gamesNS: 1 },
  });
  assert.equal(twoNil.rubberFinished, true);
  assert.equal(twoNil.gamesNS, 2);
  assert.equal(twoNil.aboveNS, 700);
  assert.equal(english(twoNil.result!), "NS wins by 820 points to 0.");
  const twoOne = score({
    level: 5,
    strain: "diamonds",
    declarer: "E",
    tricks: 11,
    standing: { gamesNS: 1, gamesEW: 1 },
  });
  assert.equal(twoOne.aboveEW, 500);
  assert.equal(english(twoOne.result!), "EW wins by 600 points to 0.");
  const notYet = score({
    level: 4,
    strain: "hearts",
    tricks: 9,
    standing: { gamesNS: 1 },
  });
  assert.equal(notYet.rubberFinished, false);
  assert.equal(notYet.result, null);
});

test("When the rubber ends the higher total of both lines wins, even against the side that won two games", () => {
  const lost = score({
    level: 4,
    strain: "hearts",
    tricks: 10,
    standing: {
      gamesNS: 1,
      gamesEW: 1,
      aboveNS: 50,
      belowTotalNS: 100,
      aboveEW: 1100,
      belowTotalEW: 120,
    },
  });
  assert.equal(lost.rubberFinished, true);
  assert.equal(lost.aboveNS, 550);
  // NS: 550 above + 220 below = 770; EW: 1100 + 120 = 1220.
  assert.equal(lost.belowTotalNS, 220);
  assert.equal(english(lost.result!), "EW wins by 1220 points to 770.");
  const level = score({
    level: 4,
    strain: "hearts",
    tricks: 10,
    standing: { gamesNS: 1, gamesEW: 1, belowTotalNS: 100, aboveEW: 720 },
  });
  assert.equal(level.rubberFinished, true);
  assert.equal(
    english(level.result!),
    "The rubber ends level at 720 points each."
  );
});

test("Honours score above the line for the side holding them, whether or not the contract is made", () => {
  const madeWithDefenderHonours = score({
    level: 2,
    strain: "hearts",
    tricks: 8,
    honours: { seat: "E", points: 100 },
  });
  assert.equal(madeWithDefenderHonours.aboveEW, 100);
  assert.equal(madeWithDefenderHonours.belowNS, 60);
  assert.equal(
    madeWithDefenderHonours.summary,
    "Hand 1: N bid 2♥️ and took 8 of 13 tricks. Contract made. E held honours worth 100."
  );
  const failedWithOwnHonours = score({
    level: 4,
    strain: "spades",
    tricks: 9,
    honours: { seat: "S", points: 150 },
  });
  assert.equal(failedWithOwnHonours.aboveNS, 150);
  assert.equal(failedWithOwnHonours.aboveEW, 50);
  assert.equal(failedWithOwnHonours.belowNS, 0);
});

const hand = (cards: string) =>
  cards.split(" ").map((card) => {
    const suit = { S: "spades", H: "hearts", D: "diamonds", C: "clubs" }[
      card.slice(-1)
    ]!;
    return { rank: card.slice(0, -1), suit };
  });

test("Honours: all five trump honours in one hand are 150, four are 100, four aces at no trumps 150", () => {
  const hands = {
    N: hand("AH KH QH JH 10H 2C"),
    E: hand("AS KS QS 10S 3C"),
    S: hand("AD AC KD QD JD"),
    W: hand("JS 10D 2D"),
  };
  assert.deepEqual(honoursHeld(hands, "hearts"), { seat: "N", points: 150 });
  assert.deepEqual(honoursHeld(hands, "spades"), { seat: "E", points: 100 });
  assert.deepEqual(honoursHeld(hands, "diamonds"), { seat: "S", points: 100 });
  assert.equal(honoursHeld(hands, "clubs"), null);
  assert.equal(honoursHeld(hands, "no-trump"), null);
  assert.deepEqual(
    honoursHeld({ ...hands, W: hand("AS AH AD AC") }, "no-trump"),
    { seat: "W", points: 150 }
  );
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AnnounceEventSchema, GameLogEntrySchema } from "../shared/schemas.js";
import { winnerText } from "../frontend/src/table/winnerText.js";
import { teamCaption } from "../frontend/src/table/teamCaption.js";
import { trickCaption } from "../backend/src/rules/util/tricks.js";
import {
  english,
  phrase,
  seatRef,
  seatText,
  withSeatRefs,
} from "../shared/phrase.js";
import { setLanguage } from "../frontend/src/i18n/index.js";
import {
  addGameTranslations,
  setActiveGame,
  say,
  gameWords,
} from "../frontend/src/i18n/gameText.js";

test("default seat names have translations even without a game-specific entry", () => {
  try {
    for (const [lang, player, north] of [
      ["fi", "Pelaaja 2", "Pohjoinen"],
      ["es", "Jugador 2", "Norte"],
      ["it", "Giocatore 2", "Nord"],
    ] as const) {
      setLanguage(lang);
      setActiveGame("cribbage");
      assert.equal(gameWords(null, "Player 2"), player);
      assert.equal(gameWords(null, "North"), north);
      assert.equal(gameWords(null, "Alex"), "Alex");
    }
  } finally {
    setActiveGame(null);
    setLanguage("en");
  }
});

test("seat captions and trick winners use the viewer's language", () => {
  const table = (id: string, lang: string) =>
    JSON.parse(readFileSync(`rules/${id}/${id}.${lang}.json`, "utf8"));
  for (const lang of ["fi", "es", "it"] as const) {
    addGameTranslations("canasta", { [lang]: table("canasta", lang) });
    addGameTranslations("bridge", { [lang]: table("bridge", lang) });
  }
  try {
    for (const [lang, west, east, initial] of [
      ["fi", "Länsi", "Itä", "L"],
      ["es", "Oeste", "Este", "O"],
      ["it", "Ovest", "Est", "O"],
    ] as const) {
      setLanguage(lang);
      setActiveGame("canasta");
      assert.equal(
        teamCaption(
          [{ id: "meld", team: ["W", "E"] }],
          ["meld"],
          [
            { seatId: "W", name: "West" },
            { seatId: "E", name: "East" },
          ],
          "S"
        ),
        `${west} & ${east}`
      );
      assert.equal(
        teamCaption(
          [{ id: "meld", team: ["W", "E"] }],
          ["meld"],
          [
            { seatId: "W", name: "West", ownerLabel: "West" },
            { seatId: "E", name: "East", ownerLabel: "Alex" },
          ],
          "S"
        ),
        "West & Alex"
      );
      setActiveGame("bridge");
      const event = trickCaption(
        { pileProperties: undefined },
        "trick",
        ["W", "E"],
        4
      );
      assert.equal(event.type, "set-pile-properties");
      if (event.type !== "set-pile-properties") throw new Error("wrong event");
      assert.equal(
        say(event.properties.trick.caption),
        `${initial}-${east[0]}--`
      );
      assert.match(
        say(phrase("Trick won by {player}", { player: phrase("W") })),
        new RegExp(initial)
      );
    }
  } finally {
    setActiveGame(null);
    setLanguage("en");
  }
});

test("announcements and log entries reject empty text but accept phrases", () => {
  const event = { id: 1, gameId: "g", playerId: null, type: "announce" };
  const entry = { index: 0, turnNumber: 0, kind: "move" };
  assert.equal(
    AnnounceEventSchema.safeParse({ ...event, text: "" }).success,
    false
  );
  assert.equal(
    GameLogEntrySchema.safeParse({ ...entry, message: "" }).success,
    false
  );
  assert.equal(
    AnnounceEventSchema.safeParse({ ...event, text: { key: "Hello" } }).success,
    true
  );
  assert.equal(
    GameLogEntrySchema.safeParse({ ...entry, message: { key: "Hello" } })
      .success,
    true
  );
});

test("winner overlay translates game labels, team results and ties", () => {
  const table = (id: string) =>
    JSON.parse(readFileSync(`rules/${id}/${id}.fi.json`, "utf8"));
  setLanguage("fi");
  addGameTranslations("shithead", { fi: table("shithead") });
  addGameTranslations("marjapussi", { fi: table("marjapussi") });
  try {
    setActiveGame("shithead");
    assert.equal(winnerText("P1", "Loser", []).label, "Häviäjä");
    setActiveGame("marjapussi");
    assert.equal(
      winnerText("Team NS (North & South)", undefined, []).name,
      "Joukkue NS (Pohjoinen ja Etelä)"
    );
    assert.equal(winnerText("Tie at 12", undefined, []).name, "Tasapeli: 12");
  } finally {
    setActiveGame(null);
    setLanguage("en");
  }
});

test("a seat in a message reads as the table names it, in the viewer's language", () => {
  const message = phrase("{player} takes the trick", { player: seatRef("N") });
  const seats = [
    { seatId: "N", name: "North" },
    { seatId: "E", name: "East", ownerLabel: "Aino" },
  ];
  try {
    addGameTranslations("seat-ref-test", {
      fi: { "{player} takes the trick": "{player} vie tikin" },
    });
    setLanguage("fi");
    setActiveGame("seat-ref-test", seats);
    assert.equal(say(message), "Pohjoinen vie tikin");
    assert.equal(say(seatText("E")), "Aino");
    assert.deepEqual(AnnounceEventSchema.shape.text.parse(message), message);
  } finally {
    setActiveGame(null);
    setLanguage("en");
  }
  assert.equal(english(message), "N takes the trick");
});

test("text kept in a game's state names its seats by reference when shown", () => {
  const seats = [
    { id: "N", name: "North" },
    { id: "E", name: "East" },
  ];
  const kept = phrase("Hand {n}: {player} wins, {detail}", {
    n: 2,
    player: "North",
    detail: phrase("dealer {dealer}", { dealer: "E" }),
  });
  assert.deepEqual(
    withSeatRefs(kept, seats),
    phrase("Hand {n}: {player} wins, {detail}", {
      n: 2,
      player: seatRef("N"),
      detail: phrase("dealer {dealer}", { dealer: seatRef("E") }),
    })
  );
  assert.equal(withSeatRefs("North", seats), "North");
});

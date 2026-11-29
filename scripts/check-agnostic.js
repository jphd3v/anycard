#!/usr/bin/env node

/**
 * Keeps generic engine, frontend and shared code free of game-specific logic.
 *
 * Scans every source file under the configured roots except the game modules
 * themselves, and fails on:
 * - a registered game id (`gin-rummy`, also the identifier `ginrummy`/`ginRummy`), read from `rules/`,
 * - a game-specific domain term from `agnostic-config.json` (trick, meld, trump, ...),
 * - a comparison or switch of `rulesId` against a literal game id.
 *
 * `cardTerms` lists ids that are also generic card vocabulary (the Joker card).
 * There is no per-line exemption: move game logic into its rule module.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = /\.(ts|tsx|js|jsx)$/;
const SKIPPED_DIRECTORIES = new Set(["node_modules", "dist", ".git"]);
const WORD = /[a-z0-9]+(?:-[a-z0-9]+)*/gi;
const RULES_ID_LITERAL =
  /\brulesId\s*[!=]==?\s*["'`]|["'`]\s*[!=]==?\s*[\w.]*rulesId\b|\bswitch\s*\([^)]*\brulesId\b/;

/** Ids of the games configured under `rules/`. */
export function gameIds(root) {
  const rules = path.join(root, "rules");
  return fs
    .readdirSync(rules, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() &&
        fs.existsSync(path.join(rules, entry.name, "meta.json"))
    )
    .map((entry) => entry.name);
}

function forbiddenTokens(root, config) {
  const cardTerms = new Set(config.cardTerms);
  const fromGames = gameIds(root).flatMap((id) => [id, id.replaceAll("-", "")]);
  return new Set(
    [...config.forbiddenTokens, ...fromGames]
      .map((token) => token.toLowerCase())
      .filter((token) => !cardTerms.has(token))
  );
}

/** Words of a line, including each part of a hyphenated word. */
function wordsOf(code) {
  const words = [];
  for (const [word] of code.matchAll(WORD)) {
    const lower = word.toLowerCase();
    words.push(lower);
    if (lower.includes("-")) words.push(...lower.split("-"));
  }
  return words;
}

export function runAgnosticCheck(root = ROOT) {
  const config = JSON.parse(
    fs.readFileSync(path.join(root, "scripts/agnostic-config.json"), "utf-8")
  );
  const tokens = forbiddenTokens(root, config);
  const phrases = [...tokens].filter((token) => token.includes(" "));
  const excluded = (relative) =>
    config.excludePaths.some((p) => relative === p || relative.startsWith(p));
  const violations = [];
  let filesScanned = 0;

  const scanFile = (relative) => {
    filesScanned++;
    const lines = fs
      .readFileSync(path.join(root, relative), "utf-8")
      .split("\n");
    lines.forEach((line, index) => {
      const trimmed = line.trim();
      if (/^(\/\/|\*|\/\*)/.test(trimmed)) return;
      const code = line.split("//")[0];
      const words = wordsOf(code);
      const spaced = ` ${words.join(" ")} `;
      const found = new Set([
        ...words.filter((word) => tokens.has(word)),
        ...phrases.filter((phrase) => spaced.includes(` ${phrase} `)),
      ]);
      for (const token of found)
        violations.push({
          file: relative,
          line: index + 1,
          type: "forbidden-token",
          token,
          context: trimmed,
        });
      if (RULES_ID_LITERAL.test(code))
        violations.push({
          file: relative,
          line: index + 1,
          type: "rulesid-switch",
          context: trimmed,
        });
    });
  };

  const scan = (relative) => {
    if (excluded(relative)) return;
    const stat = fs.statSync(path.join(root, relative));
    if (stat.isFile()) {
      if (SOURCE.test(relative)) scanFile(relative);
      return;
    }
    for (const entry of fs.readdirSync(path.join(root, relative))) {
      if (!SKIPPED_DIRECTORIES.has(entry))
        scan(path.posix.join(relative, entry));
    }
  };
  for (const scanRoot of config.scanRoots) {
    if (!fs.existsSync(path.join(root, scanRoot)))
      throw new Error(
        `agnostic-config.json scan root ${scanRoot} does not exist`
      );
    scan(scanRoot);
  }

  return { violations, filesScanned, scanRoots: config.scanRoots };
}

function main() {
  const { violations, filesScanned, scanRoots } = runAgnosticCheck();
  console.log(
    `🔍 Checked ${filesScanned} files under ${scanRoots.join(", ")} for game-specific code.`
  );
  if (violations.length === 0) {
    console.log("✅ No violations found.");
    return;
  }

  console.error(`❌ Found ${violations.length} violation(s):\n`);
  for (const v of violations) {
    const what =
      v.type === "forbidden-token"
        ? `game-specific term "${v.token}"`
        : "rulesId compared with a literal game id";
    console.error(`${v.file}:${v.line}: ${what}\n   ${v.context}`);
  }
  console.error(
    "\nMove game-specific logic into the game's rule module and expose it through the plugin interface."
  );
  process.exit(1);
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  main();
}

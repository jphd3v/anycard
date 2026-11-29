/**
 * The texts each translation table must cover, read from the code and the
 * game files: every literal passed to `t` or `phrase`, and a game's own words
 * in its files (name, tagline, layout labels).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export const root = join(import.meta.dirname, "..");

function sources(dir: string, skip: (path: string) => boolean): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (skip(path)) return [];
    if (statSync(path).isDirectory()) return sources(path, skip);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

const literal = String.raw`"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'`;
const call = new RegExp(String.raw`\b(?:t|phrase)\(\s*(?:${literal})`, "g");

export function keysIn(code: string): string[] {
  return [...code.matchAll(call)].map((m) =>
    (m[1] ?? m[2]).replace(/\\(["'\\])/g, "$1").replace(/\\n/g, "\n")
  );
}

export const usesTemplateKey = (code: string) =>
  /\b(?:t|phrase)\(\s*`/.test(code);

const IMPL = join(root, "backend/src/rules/impl");

/** The code whose texts the app's tables translate: all but the games'. */
export const appSources = () => [
  ...sources(join(root, "frontend/src"), (p) => p.endsWith("/i18n")),
  ...sources(join(root, "backend/src"), (p) => p === IMPL),
  ...sources(join(root, "shared"), () => false),
];

export function appKeys(): Set<string> {
  return new Set([
    ...appSources().flatMap((file) => keysIn(readFileSync(file, "utf8"))),
    // Words games take from the app's table rather than their own.
    ...["Player", "Setup"],
    ...["Player 1", "Player 2", "Player 3", "Player 4"],
    ...["North", "East", "South", "West", "N", "E", "S", "W"],
  ]);
}

export const gameIds = () =>
  readdirSync(join(root, "rules")).filter((id) =>
    statSync(join(root, "rules", id)).isDirectory()
  );

/** A label is a word to translate, not a card ("Q♦") or a code ("B3"). */
const isWords = (label: string) => /\p{Ll}{2}/u.test(label);

function labelsIn(value: unknown, out: Set<string>): void {
  if (Array.isArray(value)) {
    for (const item of value) labelsIn(item, out);
    return;
  }
  if (!value || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value)) {
    if (key === "cards") continue;
    if (
      (key === "label" || key === "text" || key === "title") &&
      typeof child === "string" &&
      isWords(child)
    ) {
      out.add(child);
    } else {
      labelsIn(child, out);
    }
  }
}

/** Everything of one game a player may read, in English. */
export function gameKeys(rulesId: string): Set<string> {
  const dir = join(root, "rules", rulesId);
  const keys = new Set<string>();
  const impl = join(IMPL, `${rulesId}.ts`);
  try {
    for (const key of keysIn(readFileSync(impl, "utf8"))) keys.add(key);
  } catch {
    // A game without a module of its own.
  }
  const meta = JSON.parse(readFileSync(join(dir, "meta.json"), "utf8"));
  for (const field of [
    "gameName",
    "tagline",
    "description",
    "category",
    "winnerLabel",
  ]) {
    if (typeof meta[field] === "string") keys.add(meta[field]);
  }
  for (const file of readdirSync(dir)) {
    if (/\.(layout-[a-z]+|initial-state)\.json$/.test(file)) {
      labelsIn(JSON.parse(readFileSync(join(dir, file), "utf8")), keys);
    }
  }
  return keys;
}

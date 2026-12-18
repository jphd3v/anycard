#!/usr/bin/env node
// Fails when a change lowers the quality bar instead of meeting it: new lint or type
// suppressions, skipped or focused tests, unfinished-work markers, deleted tests, weakened
// lint rules or strictness settings, lowered thresholds, edited or deleted save fixtures.
//
// A test may be deleted together with what it tests: a production module it imports, a
// module it names in a `// Tests: <path>` line (for browser specs, which import none), or the
// game whose scenarios it holds.
//
// Compares the working tree (including uncommitted changes) with GUARD_BASE, or with the
// merge base of HEAD and main. `--staged` checks only the staged diff.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

const git = (...args) =>
  execFileSync("git", args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
const tryGit = (...args) => {
  try {
    return git(...args);
  } catch {
    return "";
  }
};

const staged = process.argv.includes("--staged");
const base =
  process.env.GUARD_BASE || tryGit("merge-base", "HEAD", "main") || "HEAD";
const range = staged ? ["--cached"] : [base];
const scope = [
  "--",
  ".",
  ":!package-lock.json",
  ":!**/package-lock.json",
  ":!tools/anti-slop",
  ":!scripts/check-guards.mjs",
];
const fixtures = [":!test/guards.test.ts"];

/** The file's content before the change, or "" when it did not exist. */
const before = (file) => tryGit("show", `${staged ? "HEAD" : base}:${file}`);
/** The file's content after the change, or "" when it no longer exists. */
const after = (file) => {
  if (staged) return tryGit("show", `:${file}`);
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
};

const problems = [];

const addedLines = [];
let file = "";
for (const line of git(
  "diff",
  "--unified=0",
  "--no-color",
  ...range,
  ...scope,
  ...fixtures
).split("\n")) {
  if (line.startsWith("+++ ")) file = line.slice(6);
  else if (line.startsWith("+") && !line.startsWith("+++"))
    addedLines.push({ file, text: line.slice(1) });
}

// `git diff` leaves out files that are not tracked yet; the working-tree check counts them as added.
const untracked = staged
  ? []
  : git("ls-files", "--others", "--exclude-standard", ...scope)
      .split("\n")
      .filter(Boolean);
for (const f of untracked)
  if (!fixtures.some((x) => x === `:!${f}`))
    for (const text of after(f).split("\n")) addedLines.push({ file: f, text });

const isTest = (p) =>
  /^test\/.*\.(test|spec)\.ts$|^test\/integration\/scenarios\/.*\.json$|^e2e\//.test(
    p
  );
const isLintConfig = (p) =>
  /(^|\/)(eslint|oxlint)\.config\.[cm]?[jt]s$/.test(p);

const banned = [
  [/eslint-disable|oxlint-disable/, "lint suppression"],
  [/@ts-(ignore|expect-error|nocheck)/, "type-check suppression"],
  [
    /\b(it|test|describe)\.(skip|only|todo|fixme)\b|\bx(it|describe|test)\(|\bf(it|describe)\(/,
    "skipped or focused test",
  ],
  [/^\s*-\s*(skip|optional)\s*:\s*true/, "skipped Maestro step"],
  [/\b(TODO|FIXME|XXX|HACK)\b/, "unfinished-work marker"],
  [/not implemented|unimplemented/i, "unimplemented stub"],
];
// Prose may name these markers; only code and configuration are checked.
// Convex's generated bindings are tool output that must be committed as written.
for (const { file: f, text } of addedLines) {
  if (f.endsWith(".md") || f.startsWith("convex/_generated/")) continue;
  for (const [re, what] of banned)
    if (re.test(text)) problems.push(`${f}: added ${what}: ${text.trim()}`);
  if (isTest(f) && /\b(skip|only|todo)\s*:\s*(true|["'`])/.test(text))
    problems.push(`${f}: added skipped or focused test: ${text.trim()}`);
  if (
    isLintConfig(f) &&
    /["'](off|warn)["']|:\s*[01]\s*[,\]}]|^\s*[01]\s*,/.test(text)
  )
    problems.push(
      `${f}: lint rule turned off or down to a warning: ${text.trim()}`
    );
}

const nameStatus = git(
  "diff",
  "--name-status",
  "--no-renames",
  ...range,
  ...scope
)
  .split("\n")
  .filter(Boolean)
  .map((l) => l.split("\t"))
  .concat(untracked.map((f) => ["A", f]));
const deleted = new Set(
  nameStatus.filter(([status]) => status === "D").map(([, p]) => p)
);

const savesAdr = "docs/adr/0006-games-are-kept-and-replayed.md";
const breakLine = /^- \d{4}-\d{2}-\d{2} ([a-z0-9-]+): \S/;
/** Games for which this change adds a dated owner-chosen break to ADR 0006. */
const ownerBrokeOldGames = new Set(
  after(savesAdr)
    .split("\n")
    .filter((line) => !before(savesAdr).split("\n").includes(line))
    .map((line) => breakLine.exec(line)?.[1])
    .filter(Boolean)
);

/** True when the deleted test imported or named a production module, or read a directory, that is deleted too. */
const testedModuleDeleted = (p) => {
  const game = /^test\/integration\/scenarios\/([^/]+)\//.exec(p)?.[1];
  if (game && deleted.has(`rules/${game}/meta.json`)) return true;
  for (const [, dir] of before(p).matchAll(/"((?:[\w.-]+\/)+[\w.-]+)"/g))
    if (
      !dir.startsWith("test/") &&
      [...deleted].some((file) => file.startsWith(`${dir}/`))
    )
      return true;
  for (const [, named] of before(p).matchAll(/^\/\/ Tests: (\S+)$/gm))
    if (!named.startsWith("test/") && deleted.has(named)) return true;
  for (const [, spec] of before(p).matchAll(
    /(?:from\s+|import\(\s*)["'](\.[^"']+)["']/g
  )) {
    const target = path.posix.join(path.posix.dirname(p), spec);
    if (target.startsWith("test/")) continue;
    const stem = target.replace(/\.[cm]?js$/, "");
    if (
      [target, `${stem}.ts`, `${stem}.tsx`, `${stem}.js`].some((m) =>
        deleted.has(m)
      )
    )
      return true;
  }
  return false;
};

for (const [status, p] of nameStatus) {
  if (status === "D" && isTest(p) && !testedModuleDeleted(p))
    problems.push(`${p}: test deleted while the code it tests remains`);
  // Committed saves are how old games replay (docs/adr/0006); only a removed game may drop its
  // own, or one whose break the owner chose, recorded by a line the same change adds to the ADR.
  const savedGame = /^test\/fixtures\/saves\/([^/]+)\//.exec(p)?.[1];
  if (
    savedGame &&
    status !== "A" &&
    !(status === "D" && deleted.has(`rules/${savedGame}/meta.json`)) &&
    !ownerBrokeOldGames.has(savedGame)
  )
    problems.push(
      `${p}: a committed save fixture was changed or deleted; old games must replay the same (docs/adr/0006). Decide how they replay instead of re-recording it (docs/agents/verification.md, Save fixtures)`
    );
}

// Strictness settings that must stay once present.
const kept = [
  ["package.json", /--max-warnings 0/, "ESLint --max-warnings 0"],
  ["package.json", /--deny-warnings/, "oxlint --deny-warnings"],
  ["package.json", /semgrep scan[^"]*--error/, "semgrep --error"],
  ["playwright.config.ts", /forbidOnly:\s*true/, "Playwright forbidOnly"],
  ["playwright.config.ts", /retries:\s*0\b/, "Playwright retries: 0"],
  [
    "playwright.config.ts",
    /trace:\s*"retain-on-failure"/,
    "Playwright failure traces",
  ],
  [
    "package.json",
    /"verify":\s*"node scripts\/verify\.mjs"/,
    "the verify driver",
  ],
];

const verifySteps = (text) =>
  new Set([...text.matchAll(/^\s*\[\s*"([\w:-]+)",/gm)].map((m) => m[1]));
{
  const f = "scripts/verify.mjs";
  const cur = verifySteps(after(f));
  for (const step of verifySteps(before(f)))
    if (!cur.has(step)) problems.push(`${f}: verify step ${step} removed`);
}
for (const [f, re, what] of kept)
  if (re.test(before(f)) && !re.test(after(f)))
    problems.push(`${f}: ${what} was removed or weakened`);

// The game-agnostic check may gain terms and scan roots, never lose them or gain exemptions.
{
  const f = "scripts/agnostic-config.json";
  const parse = (text) => (text ? JSON.parse(text) : null);
  const old = parse(before(f));
  const cur = parse(after(f)) ?? {};
  if (old?.scanRoots) {
    for (const key of ["forbiddenTokens", "scanRoots"])
      for (const value of old[key] ?? [])
        if (!(cur[key] ?? []).includes(value))
          problems.push(`${f}: ${key} lost ${value}`);
    for (const key of ["cardTerms", "excludePaths"])
      for (const value of cur[key] ?? [])
        if (!(old[key] ?? []).includes(value))
          problems.push(`${f}: ${key} gained exemption ${value}`);
  }
}

// The platform-free engine boundary may cover more files and exempt fewer, never the reverse.
{
  const f = "eslint.config.js";
  const list = (text, re) =>
    new Set(
      [...(re.exec(text)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1])
    );
  const core = /const engineCoreFiles = \[([^\]]*)\]/;
  const exempt = /const platformBoundEngineFiles = \[([^\]]*)\]/;
  const [oldCore, curCore] = [list(before(f), core), list(after(f), core)];
  // An entry may go with the file it names, never while the file stays.
  const deleted = (file) => before(file) !== "" && after(file) === "";
  for (const file of oldCore)
    if (!curCore.has(file) && !deleted(file))
      problems.push(`${f}: engineCoreFiles lost ${file}`);
  if (core.test(before(f))) {
    const oldExempt = list(before(f), exempt);
    for (const file of list(after(f), exempt))
      if (!oldExempt.has(file))
        problems.push(`${f}: platformBoundEngineFiles gained ${file}`);
  }
}

const coverage = (text) =>
  Number(/RULES_COVERAGE_THRESHOLD \?\? "([\d.]+)"/.exec(text)?.[1] ?? NaN);
{
  const f = "scripts/check-rules-coverage.mjs";
  const old = coverage(before(f));
  const cur = coverage(after(f));
  if (!isNaN(old) && !(cur >= old))
    problems.push(
      `${f}: rules coverage threshold lowered from ${old} to ${cur}`
    );
}

/** Lighthouse assertions: severity, minScore and maxNumericValue by audit name. */
const lighthouseAssertions = (text) => {
  const section = text.slice(text.indexOf("assertions:"));
  const found = new Map();
  for (const [, name, level, options = ""] of section.matchAll(
    /["']?([\w:-]+)["']?:\s*\[?\s*["'](error|warn|off)["'](?:,\s*\{([^}]*)\})?/g
  ))
    found.set(name, {
      level,
      minScore: Number(/minScore:\s*([\d.]+)/.exec(options)?.[1] ?? NaN),
      maxNumericValue: Number(
        /maxNumericValue:\s*([\d.]+)/.exec(options)?.[1] ?? NaN
      ),
    });
  return found;
};
{
  const f = "lighthouserc.cjs";
  const severity = { off: 0, warn: 1, error: 2 };
  const cur = lighthouseAssertions(after(f));
  for (const [name, old] of lighthouseAssertions(before(f))) {
    const next = cur.get(name);
    if (!next) problems.push(`${f}: assertion ${name} removed`);
    else if (severity[next.level] < severity[old.level])
      problems.push(
        `${f}: assertion ${name} lowered from ${old.level} to ${next.level}`
      );
    else if (!(isNaN(old.minScore) || next.minScore >= old.minScore))
      problems.push(
        `${f}: ${name} minScore lowered from ${old.minScore} to ${next.minScore}`
      );
    else if (!(
      isNaN(old.maxNumericValue) || next.maxNumericValue <= old.maxNumericValue
    ))
      problems.push(
        `${f}: ${name} maxNumericValue raised from ${old.maxNumericValue} to ${next.maxNumericValue}`
      );
  }
}

if (problems.length) {
  console.error(
    `Quality guard failed (compared with ${staged ? "the staged diff" : base.slice(0, 12)}):`
  );
  for (const p of problems) console.error(`  - ${p}`);
  console.error(
    "Fix the cause instead of lowering the bar. If a rule itself is wrong, ask the owner to change this script."
  );
  process.exit(1);
}
console.log("Quality guard passed.");

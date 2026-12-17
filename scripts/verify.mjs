#!/usr/bin/env node
// Runs every check in order and stops at the first failure, naming the step and where its
// evidence is. The fast static checks come first, so their findings show before the slow suites. The quality guard protects this list: a step may not be removed.
//
// `--quick` runs only the fast steps (the pre-commit hook). A full pass on a checkout
// with no uncommitted changes records the commit in .git/anycard-verified, so the
// pre-push hook does not verify the same commit again for each remote.
import fs from "node:fs";
import os from "node:os";
import { spawnSync } from "node:child_process";

const QUICK_STEPS = new Set([
  "guard",
  "format:check",
  "lint",
  "typecheck:convex",
  "typecheck:tools",
  "check:agnostic",
  "test:contracts",
]);
const quick = process.argv.includes("--quick");
const load = os.loadavg()[0];
const cores = os.cpus().length;
if (!quick && load > cores) {
  console.warn(
    `⚠ verify: the machine's load is ${Math.round(load)} on ${cores} cores, so browser tests may time out until it drops. Other apps count (Spotlight, VMs, emulators).`
  );
}

const steps = [
  ["guard", "the problems listed above"],
  ["format:check", "the files listed above; run npm run format"],
  ["lint", "the ESLint or oxlint messages above"],
  ["typecheck:convex", "the TypeScript errors above"],
  ["typecheck:tools", "the TypeScript errors above"],
  ["check:agnostic", "the game-specific terms listed above"],
  ["semgrep", "the findings above"],
  ["test:contracts", "the failing tests above"],
  ["build", "the build output above"],
  ["test:integration", "the reproduction command printed above"],
  ["test:completion", "the failing game, seed and reproduction command above"],
  [
    "test:ui-smoke",
    "test-artifacts/playwright-report and test-artifacts/test-results (screenshots, video, traces)",
  ],
  ["audit:lighthouse", "test-artifacts/lighthouse"],
];

const git = (...args) =>
  spawnSync("git", args, { encoding: "utf8" }).stdout?.trim() ?? "";
// Read before the steps run, so a commit made meanwhile is not recorded.
const head = git("rev-parse", "HEAD");
const cleanAtStart = head !== "" && git("status", "--porcelain") === "";

const run = quick ? steps.filter(([step]) => QUICK_STEPS.has(step)) : steps;
const started = Date.now();
for (const [step, evidence] of run) {
  const stepStarted = Date.now();
  console.log(`\n▶ verify: ${step}`);
  const result = spawnSync("npm", ["run", step], { stdio: "inherit" });
  const seconds = Math.round((Date.now() - stepStarted) / 1000);
  if (result.status !== 0) {
    console.error(
      `\n✖ verify failed at ${step} after ${seconds}s. Evidence: ${evidence}.`
    );
    process.exit(result.status || 1);
  }
  console.log(`✔ ${step} (${seconds}s)`);
}
console.log(
  `\n✔ verify${quick ? " --quick" : ""} passed: ${run.length} steps in ${Math.round((Date.now() - started) / 1000)}s`
);
const stillClean =
  git("rev-parse", "HEAD") === head && git("status", "--porcelain") === "";
if (!quick && cleanAtStart && stillClean) {
  fs.writeFileSync(
    git("rev-parse", "--git-path", "anycard-verified"),
    `${head}\n`
  );
}

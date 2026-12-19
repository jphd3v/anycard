#!/usr/bin/env node
// Releases HEAD everywhere, in order, stopping at the first failure:
//
//   npm run release
//
//   1. npm run deploy        functions, rules and the web app to production
//   2. npm run check:online  one online game on production
//   3. npm run release:play  the Android bundle to Play's internal testing track
//
// Everything that can fail before production changes is checked first: HEAD
// pushed and the tree clean, Java 21, Ruby 3 and the Android SDK. Where the
// environment doesn't name them, the Homebrew and Android Studio defaults are
// used (frontend/android/MOBILE_ANDROID.md). The online check reads the site
// address and the family code from the production deployment, so neither is
// typed or shown. Run it yourself, not from an agent, like release:play.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const stop = (problem) => {
  console.error(`\nStopped: ${problem}`);
  process.exit(1);
};
const output = (cmd, args) => {
  try {
    return execFileSync(cmd, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
};

if (
  process.env.CLAUDECODE ||
  process.env.CODEX_SANDBOX ||
  process.env.CODEX_SANDBOX_NETWORK_DISABLED ||
  process.env.COPILOT_AGENT
) {
  stop("npm run release deploys to production: run it yourself");
}

if (output("git", ["status", "--porcelain"]))
  stop("commit or stash your changes first: the release is HEAD as committed");
if (spawnSync("git", ["fetch", "-q", "origin", "main"]).status !== 0)
  stop("could not fetch origin");
if (
  spawnSync("git", ["merge-base", "--is-ancestor", "HEAD", "origin/main"])
    .status !== 0
)
  stop("HEAD is not on origin/main: push it first (the push verifies it)");

const env = { ...process.env };
const brewPrefix = (formula) => output("brew", ["--prefix", formula]);

if (!env.JAVA_HOME) {
  const jdk = brewPrefix("openjdk@21");
  if (jdk) env.JAVA_HOME = join(jdk, "libexec/openjdk.jdk/Contents/Home");
}
if (!env.JAVA_HOME || !existsSync(join(env.JAVA_HOME, "bin/java")))
  stop("set JAVA_HOME to Java 21 (or install Homebrew's openjdk@21)");

const rubyVersion = () =>
  spawnSync("ruby", ["-e", "print RUBY_VERSION"], { encoding: "utf8", env })
    .stdout ?? "";
if (!rubyVersion().startsWith("3.")) {
  const ruby = brewPrefix("ruby@3.3");
  if (ruby) env.PATH = `${join(ruby, "bin")}:${env.PATH}`;
}
if (!rubyVersion().startsWith("3."))
  stop("put Ruby 3 first on PATH (or install Homebrew's ruby@3.3)");

env.ANDROID_HOME ??= join(homedir(), "Library/Android/sdk");
if (!existsSync(env.ANDROID_HOME))
  stop(`no Android SDK at ${env.ANDROID_HOME}: set ANDROID_HOME`);

const step = (title, args, extraEnv = {}) => {
  console.log(`\n=== ${title}: npm run ${args.join(" ")}\n`);
  const result = spawnSync("npm", ["run", ...args], {
    stdio: "inherit",
    env: { ...env, ...extraEnv },
  });
  if (result.status !== 0) stop(`${title} failed`);
};
const prodEnv = (name) => {
  const value = output("npx", ["convex", "env", "get", name, "--prod"]);
  if (!value) stop(`could not read ${name} of the production deployment`);
  return value;
};

step("Deploy", ["deploy"]);
step("Online check", ["check:online"], {
  ONLINE_BASE_URL: prodEnv("CONVEX_SITE_URL"),
  FAMILY_CODE: prodEnv("FAMILY_CODE"),
  ONLINE_CONVEX_ARGS: "--prod",
});
step("Play", ["release:play"]);

console.log(
  "\nReleased: production is deployed and checked, Play has the build."
);

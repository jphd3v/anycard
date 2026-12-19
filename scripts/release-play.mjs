#!/usr/bin/env node
// Builds the signed release bundle from HEAD and sends it to Google Play's internal testing track
// from your own computer:
//
//   npm run release:play                 build, check, upload
//   npm run release:play -- --upload-only  upload the bundle already built for HEAD
//
// It needs JAVA_HOME (Java 21), the Android SDK, Ruby 3 with `bundle install` done, the Fastlane
// files (fastlane/, Gemfile, Gemfile.lock) and a settings file outside the repository,
// ~/.config/anycard/release.env (override with ANYCARD_RELEASE_ENV); see
// frontend/android/MOBILE_ANDROID.md. The Fastlane files are not published, so a public checkout
// cannot release. Run it yourself, not from an agent: it signs with your release key and uploads
// with your Google Play key.
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";

const PACKAGE = "io.github.jphd3v.anycard";
const BUNDLE =
  "frontend/android/app/build/outputs/bundle/release/anycard-release.aab";
const uploadOnly = process.argv.includes("--upload-only");

const stop = (problem) => {
  console.error(`Stopped: ${problem}`);
  process.exit(1);
};
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const home = (path) => path?.replace(/^~(?=\/)/, homedir());
const run = (cmd, args, env = {}) => {
  const r = spawnSync(cmd, args, {
    stdio: "inherit",
    env: { ...process.env, ...env },
  });
  if (r.status !== 0) stop(`${cmd} ${args.join(" ")} failed`);
};

if (
  process.env.CLAUDECODE ||
  process.env.CODEX_SANDBOX ||
  process.env.CODEX_SANDBOX_NETWORK_DISABLED ||
  process.env.COPILOT_AGENT
) {
  stop(
    "npm run release:play uses your release and Google Play keys: run it yourself, not from an agent"
  );
}
if (git("status", "--porcelain"))
  stop(
    "commit or stash your changes first: the build is made from HEAD as committed"
  );
if (
  spawnSync("git", ["fetch", "-q", "origin", "main"], { stdio: "inherit" })
    .status !== 0
)
  stop("could not fetch origin");
if (
  spawnSync("git", ["merge-base", "--is-ancestor", "HEAD", "origin/main"])
    .status !== 0
) {
  stop(
    "HEAD is not on origin/main: push it first. The version code is the commit count, and Play takes each one once"
  );
}
const code = Number(git("rev-list", "--count", "HEAD"));
const commit = git("rev-parse", "HEAD");
const version = JSON.parse(
  readFileSync("frontend/package.json", "utf8")
).version;

const settingsFile = home(
  process.env.ANYCARD_RELEASE_ENV ?? "~/.config/anycard/release.env"
);
if (!existsSync(settingsFile)) stop(`${settingsFile} is missing`);
const settings = parseEnv(readFileSync(settingsFile, "utf8"));
for (const key of [
  "ANYCARD_KEYSTORE_FILE",
  "ANYCARD_KEYSTORE_PASSWORD",
  "ANYCARD_KEY_ALIAS",
  "ANYCARD_KEY_PASSWORD",
  "PLAY_SERVICE_ACCOUNT_FILE",
]) {
  if (!settings[key]) stop(`set ${key} in ${settingsFile}`);
}
const keystore = home(settings.ANYCARD_KEYSTORE_FILE);
const playKey = home(settings.PLAY_SERVICE_ACCOUNT_FILE);
if (!existsSync(keystore)) stop(`${keystore} does not exist`);
if (!existsSync(playKey)) stop(`${playKey} does not exist`);

const ruby = spawnSync("ruby", ["-e", "print RUBY_VERSION"], {
  encoding: "utf8",
});
if (ruby.status !== 0 || !ruby.stdout.startsWith("3.")) {
  stop(`fastlane needs Ruby 3 first on PATH (found ${ruby.stdout || "none"})`);
}
if (spawnSync("bundle", ["check"], { stdio: "ignore" }).status !== 0) {
  stop(
    "fastlane is not installed for this Ruby: run `bundle config set --local path vendor/bundle` and `bundle install`"
  );
}

const out = join("dist-android", `anycard-${version}-${code}.aab`);
if (!uploadOnly) {
  if (!process.env.JAVA_HOME) stop("set JAVA_HOME to Java 21");
  // The app plays on the production deployment, as the Convex CLI names it.
  // These override ~/.config/anycard/frontend.env, the local development settings Vite also reads.
  const prod = (name) => {
    try {
      return execFileSync("npx", ["convex", "env", "get", name, "--prod"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "inherit"],
      }).trim();
    } catch {
      stop(
        `could not read ${name} of the production deployment: run \`npm run convex:setup -- prod\``
      );
    }
  };
  const convexUrl = prod("CONVEX_CLOUD_URL");
  const siteUrl = prod("CONVEX_SITE_URL");
  // Players must sign in with an email code: a deployment that signs anyone in without one is not production.
  const config = await fetch(`${convexUrl}/api/query`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ path: "family:config", args: {}, format: "json" }),
  })
    .then((r) => r.json())
    .catch(() => null);
  if (config?.status !== "success")
    stop(
      `${convexUrl} did not answer family:config: run \`npm run deploy\` first`
    );
  if (config.value.anonymousSignIn)
    stop(`${convexUrl} signs players in without an email code`);
  console.log(`The app will play on ${convexUrl}.`);
  run("npm", ["--prefix", "frontend", "run", "android:aab:release"], {
    VITE_CONVEX_URL: convexUrl,
    VITE_CONVEX_SITE_URL: siteUrl,
    ANYCARD_KEYSTORE_FILE: keystore,
    ANYCARD_KEYSTORE_PASSWORD: settings.ANYCARD_KEYSTORE_PASSWORD,
    ANYCARD_KEY_ALIAS: settings.ANYCARD_KEY_ALIAS,
    ANYCARD_KEY_PASSWORD: settings.ANYCARD_KEY_PASSWORD,
    ORG_GRADLE_PROJECT_appVersionCode: String(code),
    ORG_GRADLE_PROJECT_appVersionName: version,
  });
  mkdirSync("dist-android", { recursive: true });
  copyFileSync(BUNDLE, out);
}
if (!existsSync(out))
  stop(`no bundle for version code ${code}: run without --upload-only`);

// The bundle must carry the release key, not the debug key Gradle falls back to without one.
const fingerprint = (args) =>
  /SHA256: ([0-9A-F:]+)/.exec(
    execFileSync("keytool", args, {
      encoding: "utf8",
      env: { ...process.env, LC_ALL: "C" },
    })
  )?.[1];
const built = fingerprint(["-printcert", "-jarfile", out]);
// -v prints "SHA256: …" like -printcert; without it keytool -list says "(SHA-256)".
const expected = fingerprint([
  "-list",
  "-v",
  "-keystore",
  keystore,
  "-alias",
  settings.ANYCARD_KEY_ALIAS,
  "-storepass",
  settings.ANYCARD_KEYSTORE_PASSWORD,
]);
if (!built || built !== expected)
  stop(`${out} is not signed with the key in ${keystore}`);

run(
  "bundle",
  [
    "exec",
    "fastlane",
    "android",
    "internal",
    `aab:${out}`,
    `version_code:${code}`,
  ],
  {
    PLAY_SERVICE_ACCOUNT_JSON: readFileSync(playKey, "utf8"),
    FASTLANE_OPT_OUT_USAGE: "YES",
    FASTLANE_SKIP_UPDATE_CHECK: "YES",
    FASTLANE_HIDE_CHANGELOG: "YES",
  }
);
console.log(
  `\nAnycard ${version} (${code}, ${commit.slice(0, 7)}) is on the internal testing track of ${PACKAGE}. Add release notes in Play Console if you want any.`
);

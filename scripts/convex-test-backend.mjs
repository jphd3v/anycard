// Runs a throwaway local Convex backend with the app's functions deployed,
// for the browser tests and the Lighthouse audit. It is separate from the
// deployment `.env.local` selects, so it never touches a cloud deployment.
//
//   node scripts/convex-test-backend.mjs --port 3011 --site-port 3021 --dir <state dir>
//
// Starts empty, prints a line starting with "ready" once the functions are
// deployed and signing keys, the family code and test sign-in are set, and
// stops the backend on SIGTERM or SIGINT.

import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const arg = (name) => {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? undefined : process.argv[at + 1];
};
const port = arg("port");
const sitePort = arg("site-port");
const dir = arg("dir") ? resolve(arg("dir")) : undefined;
if (!port || !sitePort || !dir) {
  console.error(
    "Usage: convex-test-backend.mjs --port <n> --site-port <n> --dir <path>"
  );
  process.exit(2);
}

const binaries = join(homedir(), ".cache", "convex", "binaries");
const binary = existsSync(binaries)
  ? readdirSync(binaries)
      .sort()
      .map((version) => join(binaries, version, "convex-local-backend"))
      .filter(existsSync)
      .pop()
  : undefined;
if (!binary) {
  console.error(
    "No local Convex backend binary found. Run `npx convex dev --local --once` once; it downloads one."
  );
  process.exit(1);
}

const instanceName = "anycard-test";
const instanceSecret = randomBytes(32).toString("hex");
const adminKey = execFileSync(
  binary,
  [
    "keygen",
    "admin-key",
    "--instance-name",
    instanceName,
    "--instance-secret",
    instanceSecret,
  ],
  { encoding: "utf8" }
)
  .trim()
  .split("\n")
  .pop();

rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });

const backend = spawn(
  binary,
  [
    "--port",
    port,
    "--site-proxy-port",
    sitePort,
    "--instance-name",
    instanceName,
    "--instance-secret",
    instanceSecret,
    "--local-storage",
    join(dir, "storage"),
    "--disable-beacon",
    join(dir, "db.sqlite3"),
  ],
  { stdio: ["ignore", "ignore", "inherit"] }
);

let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  backend.kill("SIGTERM");
  process.exitCode = code;
}
process.on("SIGTERM", () => stop(0));
process.on("SIGINT", () => stop(130));
backend.on("exit", () => stop(1));

const url = `http://127.0.0.1:${port}`;
for (let attempt = 0; ; attempt += 1) {
  if (attempt === 100) {
    console.error("The local Convex backend did not start.");
    stop(1);
    break;
  }
  try {
    await fetch(`${url}/version`, { signal: AbortSignal.timeout(500) });
    break;
  } catch {
    await sleep(200);
  }
}

if (!stopping) {
  // An empty CONVEX_DEPLOYMENT keeps the checkout's own selection out of it.
  const env = {
    ...process.env,
    CONVEX_DEPLOYMENT: "",
    CONVEX_SELF_HOSTED_URL: url,
    CONVEX_SELF_HOSTED_ADMIN_KEY: adminKey,
  };
  try {
    execFileSync("npx", ["convex", "deploy", "--yes"], {
      env,
      stdio: ["ignore", "ignore", "inherit"],
    });
    execFileSync("node", ["scripts/convex-local-env.mjs"], {
      env,
      stdio: ["ignore", "ignore", "inherit"],
    });
    console.log(`ready: ${url}`);
  } catch {
    stop(1);
  }
}

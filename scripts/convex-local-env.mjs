// Prepares the local Convex backend that development and tests use: session
// signing keys, sign-in without an address, and a family code everyone on
// this machine knows. Refuses unless this checkout targets a local backend.

import { execFileSync } from "node:child_process";

export const LOCAL_FAMILY_CODE = "local-family";

const convex = (...args) =>
  execFileSync("npx", ["convex", ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });

const url = convex("env", "get", "CONVEX_CLOUD_URL").trim();
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(url)) {
  console.error(
    `[convex-local-env] This checkout targets ${url || "no deployment"}, not a local backend; run \`npx convex dev --local --once\` first.`
  );
  process.exit(1);
}

execFileSync("node", ["scripts/convex-auth-keys.mjs"], { stdio: "inherit" });
for (const [name, value] of [
  ["ANYCARD_ANONYMOUS_SIGNIN", "1"],
  ["FAMILY_CODE", LOCAL_FAMILY_CODE],
  ["SITE_URL", "http://localhost:5173"],
]) {
  convex("env", "set", name, value);
}
console.log("[convex-local-env] Local backend ready.");

// Gives a Convex deployment what Convex Auth signs sessions with: an RS256
// key pair as JWT_PRIVATE_KEY and its public half as JWKS. A deployment that
// already has a key keeps it, since a new key signs every session out.
//
//   node scripts/convex-auth-keys.mjs [--prod | --deployment <name>]
//
// The arguments go to `npx convex env`, which picks the deployment.

import { execFileSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const target = process.argv.slice(2);
const convex = (...args) =>
  execFileSync("npx", ["convex", ...args, ...target], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });

const existing = convex("env", "list")
  .split("\n")
  .some((line) => line.startsWith("JWT_PRIVATE_KEY="));
if (existing) {
  console.log("[convex-auth-keys] The deployment already has a signing key.");
  process.exit(0);
}

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const pem = privateKey
  .export({ type: "pkcs8", format: "pem" })
  .toString()
  .trimEnd()
  .replace(/\n/g, " ");
const jwks = JSON.stringify({
  keys: [{ use: "sig", ...publicKey.export({ format: "jwk" }) }],
});

// Through a file, so the key never appears in a process list.
const dir = mkdtempSync(join(tmpdir(), "convex-auth-"));
const file = join(dir, "keys.env");
try {
  writeFileSync(file, `JWT_PRIVATE_KEY="${pem}"\nJWKS='${jwks}'\n`, {
    mode: 0o600,
  });
  convex("env", "set", "--from-file", file);
} finally {
  rmSync(file, { force: true });
  rmdirSync(dir);
}
console.log("[convex-auth-keys] Set JWT_PRIVATE_KEY and JWKS.");

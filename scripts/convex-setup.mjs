// Creates (if missing) and configures this project's Convex deployment, so
// nothing is done in the Convex dashboard.
//
//   node scripts/convex-setup.mjs dev     the project's cloud dev deployment
//   node scripts/convex-setup.mjs prod    the production deployment
//
// Settings come from files outside the repository, readable only by you:
//   ~/.config/anycard/convex.env   FAMILY_CODE=<the code the family joins with>
//                                  CONVEX_TEAM=<team slug>  (optional; needed to create a deployment
//                                  before this checkout is linked to the project)
//   ~/.config/anycard/brevo.env    BREVO_API_KEY=...  BREVO_SENDER=<verified sender address>
// Deployments are created in Europe (Ireland), the only European region.

import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  rmdirSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const REGION = "aws-eu-west-1";
const kind = process.argv[2];
if (kind !== "dev" && kind !== "prod") {
  console.error("Usage: node scripts/convex-setup.mjs <dev|prod>");
  process.exit(1);
}
// `--prod` picks the production deployment; the dev one is the CLI's default.
const target = kind === "prod" ? ["--prod"] : [];

const run = (args, options = {}) =>
  execFileSync("npx", ["convex", ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
    ...options,
  });

function read(name) {
  const file = join(homedir(), ".config", "anycard", name);
  if (!existsSync(file)) {
    console.error(`[convex-setup] ${file} is missing.`);
    process.exit(1);
  }
  const values = {};
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (match) values[match[1]] = match[2].replace(/^(["'])(.*)\1$/, "$2");
  }
  return values;
}

const family = read("convex.env");
const brevo = read("brevo.env");
for (const [values, key] of [
  [family, "FAMILY_CODE"],
  [brevo, "BREVO_API_KEY"],
  [brevo, "BREVO_SENDER"],
]) {
  if (!values[key]) {
    console.error(`[convex-setup] ${key} is not set.`);
    process.exit(1);
  }
}

// The CLI may default to the local backend, which is not a cloud deployment.
let exists = true;
try {
  exists = run(["env", "get", "CONVEX_CLOUD_URL", ...target], {
    stdio: ["ignore", "pipe", "ignore"],
  })
    .trim()
    .startsWith("https://");
} catch {
  exists = false;
}
if (!exists) {
  console.log(`[convex-setup] Creating the ${kind} deployment in ${REGION}.`);
  // Without a linked project in this checkout, the CLI needs the team too.
  const ref = kind === "prod" ? "prod" : "eu-dev";
  const reference = family.CONVEX_TEAM
    ? `${family.CONVEX_TEAM}:anycard:${ref}`
    : ref;
  run(
    [
      "deployment",
      "create",
      reference,
      "--type",
      kind,
      "--region",
      REGION,
      "--select",
      ...(kind === "prod" ? ["--default"] : []),
    ],
    { stdio: "inherit" }
  );
}

execFileSync("node", ["scripts/convex-auth-keys.mjs", ...target], {
  stdio: "inherit",
});

const site = run(["env", "get", "CONVEX_SITE_URL", ...target]).trim();
const settings = {
  FAMILY_CODE: family.FAMILY_CODE,
  BREVO_API_KEY: brevo.BREVO_API_KEY,
  BREVO_SENDER: brevo.BREVO_SENDER,
  SITE_URL: site,
  // Sign-in without an address is for development only.
  ...(kind === "dev" ? { ANYCARD_ANONYMOUS_SIGNIN: "1" } : {}),
};

// Through a file, so no secret appears in a process list.
const dir = mkdtempSync(join(tmpdir(), "convex-setup-"));
const file = join(dir, "settings.env");
try {
  writeFileSync(
    file,
    Object.entries(settings)
      .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
      .join("\n") + "\n",
    { mode: 0o600 }
  );
  run(["env", "set", "--from-file", file, ...target]);
} finally {
  rmSync(file, { force: true });
  rmdirSync(dir);
}
if (kind === "prod") {
  try {
    run(["env", "remove", "ANYCARD_ANONYMOUS_SIGNIN", ...target]);
  } catch {
    // Not set, as it should be.
  }
}
console.log(`[convex-setup] The ${kind} deployment is ready: ${site}`);

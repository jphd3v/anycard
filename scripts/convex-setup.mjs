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
// Deployments are created in Europe (Ireland), the only European region; a
// deployment found elsewhere is replaced and deleted.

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

/**
 * Calls the Management API as the account `npx convex login` signed in, and
 * stops on a refusal.
 */
async function api(method, path, body) {
  const { accessToken } = JSON.parse(
    readFileSync(join(homedir(), ".convex", "config.json"), "utf8")
  );
  const response = await fetch(`https://api.convex.dev/v1/${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) {
    console.error(
      `[convex-setup] ${method} ${path}: ${response.status} ${await response.text()}`
    );
    process.exit(1);
  }
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

/**
 * Replaces the deployment at this address with one in REGION. A project has
 * one default deployment of a kind, so the new one is created beside it, takes
 * the default over, and the old one is deleted (recoverable for 7 days).
 */
async function replaceDeployment(url, reference) {
  const old = new URL(url).hostname.split(".")[0];
  const { projectId } = await api("GET", `deployments/${old}`);
  const created = await api("POST", `projects/${projectId}/create_deployment`, {
    type: kind,
    region: REGION,
    reference,
    isDefault: false,
  });
  console.log(`[convex-setup] Created ${created.name}.`);
  await api("PATCH", `deployments/${old}`, { isDefault: false });
  await api("PATCH", `deployments/${created.name}`, { isDefault: true });
  if (!inRegion(cloudUrl())) {
    console.error(
      `[convex-setup] ${created.name} did not become the ${kind} deployment; ${old} is kept.`
    );
    process.exit(1);
  }
  await api("POST", `deployments/${old}/delete`);
  console.log(`[convex-setup] Deleted ${old} (recoverable for 7 days).`);
}

// A deployment outside the US carries its region in its address
// (<name>.eu-west-1.convex.cloud), and its region never changes: one elsewhere
// is replaced by a new one here. The CLI may also default to the local
// backend, which is not a cloud deployment.
const cloudUrl = () => {
  try {
    return run(["env", "get", "CONVEX_CLOUD_URL", ...target], {
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
};
const inRegion = (url) =>
  url.startsWith("https://") && url.includes(".eu-west-1.");
const found = cloudUrl();
const ref = kind === "prod" ? "eu-prod" : "eu-dev";
if (found.startsWith("https://") && !inRegion(found)) {
  console.log(`[convex-setup] ${found} is outside ${REGION}; replacing it.`);
  await replaceDeployment(found, ref);
} else if (!inRegion(found)) {
  console.log(`[convex-setup] Creating the ${kind} deployment in ${REGION}.`);
  // Without a linked project in this checkout, the CLI needs the team too.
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
      // Selecting writes .env.local, which `npx convex dev` pushes to: never
      // the production deployment.
      ...(kind === "prod" ? ["--default"] : ["--select"]),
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

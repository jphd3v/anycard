import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const workspaceRoot = path.resolve(
  fileURLToPath(new URL(".", import.meta.url)),
  ".."
);

function readGit(args: string[]): string | null {
  try {
    return execFileSync("git", args, {
      cwd: workspaceRoot,
      encoding: "utf8",
    }).trim();
  } catch {
    return null;
  }
}

const envCommitSha =
  process.env.RENDER_GIT_COMMIT ??
  process.env.GITHUB_SHA ??
  process.env.GIT_COMMIT_SHA ??
  readGit(["rev-parse", "HEAD"]);
const envCommitDate =
  process.env.GIT_COMMIT_DATE ??
  process.env.GIT_COMMIT_TIMESTAMP ??
  readGit(["log", "-1", "--format=%ct"]);
const envCommitShort = envCommitSha ? envCommitSha.slice(0, 7) : null;
const buildTimestamp = new Date().toISOString().slice(0, 16).replace("T", " ");

if (!envCommitShort) {
  throw new Error(
    "Missing commit SHA. Set RENDER_GIT_COMMIT, GITHUB_SHA, or GIT_COMMIT_SHA."
  );
}
const commitHash = envCommitShort;
const commitDate = (() => {
  if (!envCommitDate) {
    return buildTimestamp;
  }
  const numeric = Number(envCommitDate);
  if (Number.isFinite(numeric)) {
    const ms = envCommitDate.length <= 10 ? numeric * 1000 : numeric;
    return new Date(ms).toISOString().slice(0, 16).replace("T", " ");
  }
  const parsed = new Date(envCommitDate);
  if (!Number.isNaN(parsed.valueOf())) {
    return parsed.toISOString().slice(0, 16).replace("T", " ");
  }
  return buildTimestamp;
})();

// Local settings live outside the repository, so no secret sits in a checkout.
// Variables already set win, so a release or a test can blank one; Vite passes
// the VITE_ ones to the app. The offline Android build reads none.
function loadLocalSettings(mode: string): void {
  if (mode === "offline-android") return;
  const file = path.join(os.homedir(), ".config", "anycard", "frontend.env");
  if (!existsSync(file)) return;
  for (const [key, value] of Object.entries(
    parseEnv(readFileSync(file, "utf8"))
  )) {
    process.env[key] ??= value;
  }
}

export default defineConfig(({ command, mode }) => {
  loadLocalSettings(mode);
  // The dev server plays against the local Convex backend unless told otherwise.
  if (command === "serve") {
    process.env.VITE_CONVEX_URL ??= "http://127.0.0.1:3210";
  }

  return {
    envDir: false,
    plugins: [react(), tailwindcss()],
    define: {
      __COMMIT_HASH__: JSON.stringify(commitHash),
      __COMMIT_DATE__: JSON.stringify(commitDate),
    },
    server: {
      host: true,
      fs: {
        allow: [workspaceRoot],
      },
    },
  };
});

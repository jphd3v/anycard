import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { createLogger, defineConfig } from "vite";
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

function isLocalhostLikeHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return (
    normalized === "localhost" ||
    normalized === "127.0.0.1" ||
    normalized === "::1"
  );
}

function validateSupabaseEnvForProductionBuild(
  command: "build" | "serve",
  mode: string
): void {
  if (command !== "build" || mode !== "production") {
    return;
  }

  const resolvedEnv = process.env;

  const supabaseUrl = resolvedEnv.VITE_SUPABASE_URL?.trim();
  const supabaseKey = resolvedEnv.VITE_SUPABASE_PUBLISHABLE_KEY?.trim();
  const supabaseRedirectTo =
    resolvedEnv.VITE_SUPABASE_EMAIL_REDIRECT_TO?.trim();
  const anySupabaseEnvSet = Boolean(
    supabaseUrl || supabaseKey || supabaseRedirectTo
  );

  if (!anySupabaseEnvSet) {
    return;
  }

  if (!supabaseUrl || !supabaseKey) {
    throw new Error(
      "Invalid Supabase env configuration: set both VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY for production builds."
    );
  }

  if (!supabaseRedirectTo) {
    throw new Error(
      "Invalid Supabase env configuration: set VITE_SUPABASE_EMAIL_REDIRECT_TO to your public HTTPS app URL for production builds."
    );
  }

  let parsedRedirectTo: URL;
  try {
    parsedRedirectTo = new URL(supabaseRedirectTo);
  } catch {
    throw new Error(
      "Invalid Supabase env configuration: VITE_SUPABASE_EMAIL_REDIRECT_TO must be a full URL."
    );
  }

  if (parsedRedirectTo.protocol !== "https:") {
    throw new Error(
      "Invalid Supabase env configuration: VITE_SUPABASE_EMAIL_REDIRECT_TO must use https:// in production builds."
    );
  }

  if (isLocalhostLikeHost(parsedRedirectTo.hostname)) {
    throw new Error(
      "Invalid Supabase env configuration: VITE_SUPABASE_EMAIL_REDIRECT_TO cannot point to localhost in production builds."
    );
  }
}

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

// The dev and preview servers forward API routes and the socket to the
// backend, so the page talks to its own origin as it does in production.
const devBackendUrl = process.env.VITE_SERVER_URL ?? "http://localhost:3000";
const devProxy = {
  "^/(active-games|config|healthz)(/|$)": devBackendUrl,
  "/socket.io": { target: devBackendUrl, ws: true },
};

// A page that closes while the socket proxy is writing (every browser test
// does) makes Vite log a stack trace for the closed connection; that is noise,
// any other proxy error still shows.
const logger = createLogger();
const logError = logger.error.bind(logger);
logger.error = (message, options) => {
  if (
    /ws proxy (socket )?error/.test(message) &&
    /EPIPE|ECONNRESET/.test(`${message} ${options?.error?.message ?? ""}`)
  ) {
    return;
  }
  logError(message, options);
};

export default defineConfig(({ command, mode }) => {
  loadLocalSettings(mode);
  validateSupabaseEnvForProductionBuild(command, mode);

  return {
    envDir: false,
    customLogger: logger,
    plugins: [react(), tailwindcss()],
    define: {
      __COMMIT_HASH__: JSON.stringify(commitHash),
      __COMMIT_DATE__: JSON.stringify(commitDate),
    },
    server: {
      host: true,
      proxy: devProxy,
      fs: {
        allow: [workspaceRoot],
      },
    },
  };
});

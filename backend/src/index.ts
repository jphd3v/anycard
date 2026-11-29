import "./game-data-fs.js";
import http from "node:http";
import express from "express";
import cors from "cors";
import { Server } from "socket.io";
import { initSocket } from "./socket.js";
import {
  closeTable,
  getActiveGameSummaries,
  getGameSummary,
  noteGameRestored,
  noteGameSaved,
} from "./session/tables.js";
import { seatHeldBy } from "./session/seat-holders.js";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  configurationProblems,
  getEnvironmentConfig,
  getEnvironmentVariablesInfo,
} from "./config.js";
import { getBackendBuildInfo } from "./build-info.js";
import {
  clientAddress,
  createRateLimit,
  isLoopbackAddress,
} from "./util/rate-limit.js";
import { configureGameStore } from "./state.js";
import { checkFamilyRequest, getFamily } from "./identity/family.js";
import {
  startOnlineSaves,
  supabaseOnlineSaveStore,
} from "./persistence/online-saves.js";
import {
  checkIdentityTables,
  isSupabaseIdentityEnabled,
  verifySupabaseAccessToken,
} from "./identity/supabase-identity.js";

// A failed promise nobody awaited is logged; the server keeps running for the
// tables that are fine.
process.on("unhandledRejection", (reason) => {
  console.error("[process] Unhandled rejection", reason);
});
// A synchronous throw that escaped every handler leaves the process in an
// unknown state, so it is logged and the process exits for the host to
// restart it (online saves bring the games back). Socket handlers catch their
// own errors, so a bad message never gets this far.
process.on("uncaughtException", (error) => {
  console.error("[process] Uncaught exception", error);
  process.exit(1);
});

// Get the project root directory (two levels up from this file)
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const config = getEnvironmentConfig();
configureGameStore({
  finishedGameTtlMs: config.finishedGameTtlMs,
  maxActiveGames: config.maxActiveGames,
  warn: (message, details) => console.warn(message, details),
});
const PORT = config.port;

// The web app is served from this origin. Only the Android WebView loads the
// app from its own origin and calls the REST routes cross-origin; socket.io
// runs websocket-only, which browsers do not subject to CORS.
const ANDROID_APP_ORIGINS = ["https://localhost", "http://localhost"];

const app = express();
app.use(cors({ origin: ANDROID_APP_ORIGINS }));

/** Requests per address and minute to the REST routes that read or close games. */
const restLimit = createRateLimit(120, 60_000);
const rateLimited: express.RequestHandler = (req, res, next) => {
  const address = clientAddress(
    req.headers["x-forwarded-for"],
    req.socket.remoteAddress
  );
  if (isLoopbackAddress(address) || restLimit.take(address)) {
    next();
    return;
  }
  res.status(429).json({ ok: false, message: "Too many requests" });
};

// With sign-in on, which games exist is the family's business: the game list
// and lookups need a member's token, as every socket command does.
const familyOnly: express.RequestHandler = (req, res, next) => {
  if (!isSupabaseIdentityEnabled()) {
    next();
    return;
  }
  checkFamilyRequest(req.header("authorization"), {
    verify: verifySupabaseAccessToken,
    isMember: (userId) => getFamily().isMember(userId),
  })
    .then((status) => {
      if (status === 200) next();
      else res.status(status).json({ ok: false, message: "Family only" });
    })
    .catch(next);
};

app.get("/active-games", rateLimited, familyOnly, (_req, res) => {
  const games = getActiveGameSummaries();
  res.json({ games });
});

app.get("/active-games/:gameId", rateLimited, familyOnly, (req, res) => {
  const { gameId } = req.params;
  const info = getGameSummary(gameId);
  if (!info) {
    res.status(404).json({ ok: false, message: "Game not found" });
    return;
  }
  res.json({ ok: true, game: info });
});

app.delete("/active-games/:gameId", rateLimited, familyOnly, (req, res) => {
  const sendAuthError = (status: number, message: string) => {
    res.status(status).json({ ok: false, message });
  };
  const { gameId } = req.params;
  if (typeof gameId !== "string" || gameId.trim() === "") {
    res.status(400).json({ ok: false, message: "Invalid game id" });
    return;
  }

  const close = async () => {
    if (isSupabaseIdentityEnabled()) {
      const authHeader = req.header("authorization") ?? "";
      const match = authHeader.match(/^Bearer\s+(.+)$/i);
      const bearerToken = match?.[1]?.trim() ?? "";
      if (!bearerToken) {
        sendAuthError(401, "Missing authentication token");
        return;
      }

      const identity = await verifySupabaseAccessToken(bearerToken);
      if (!identity) {
        sendAuthError(401, "Invalid authentication token");
        return;
      }

      if (!seatHeldBy(gameId, { userId: identity.userId, guestId: null })) {
        sendAuthError(403, "Only someone seated in this game can close it");
        return;
      }
    }

    const closed = closeTable(gameId);
    if (!closed) {
      res.status(404).json({ ok: false, message: "Game not found" });
      return;
    }

    res.json({ ok: true });
  };

  close().catch((error) => {
    console.error("[active-games:delete] Failed to close game", {
      gameId,
      error,
    });
    res.status(500).json({ ok: false, message: "Failed to close game" });
  });
});

app.get("/healthz", (_req, res) => {
  res.json({ ok: true });
});

app.get("/config", (_req, res) => {
  const buildInfo = getBackendBuildInfo();
  res.json({
    identityEnabled: isSupabaseIdentityEnabled(),
    backendCommitHash: buildInfo.commitHash,
    backendCommitUnixTs: buildInfo.commitUnixTs,
  });
});

// Source runs from backend/src, the build from backend/dist/backend/src.
const FRONTEND_DIST_DIR = [
  path.resolve(__dirname, "..", "..", "frontend", "dist"),
  path.resolve(__dirname, "..", "..", "..", "..", "frontend", "dist"),
].find((dir) => fs.existsSync(path.join(dir, "index.html")));

if (FRONTEND_DIST_DIR) {
  app.use(express.static(FRONTEND_DIST_DIR));
  const apiRoutes = /^\/(socket\.io|active-games|config|healthz)(\/|$)/;
  app.get("*", (req, res, next) => {
    if (apiRoutes.test(req.path)) {
      next();
      return;
    }
    res.sendFile(path.join(FRONTEND_DIST_DIR, "index.html"));
  });
}

const server = http.createServer(app);
const io = new Server(server, {
  transports: ["websocket"],
  // The largest message a client sends is a move or a game's start.
  maxHttpBufferSize: 64 * 1024,
});

async function startServer(): Promise<void> {
  const problems = configurationProblems(config);
  if (problems.length > 0) {
    throw new Error(`Refusing to start:\n  ${problems.join("\n  ")}`);
  }
  if (isSupabaseIdentityEnabled()) {
    await checkIdentityTables();
  }
  initSocket(io);

  if (config.supabaseAutosaveEnabled) {
    await startOnlineSaves(await supabaseOnlineSaveStore(), {
      onRestored: noteGameRestored,
      onSaved: noteGameSaved,
    });
  } else {
    console.log(
      "[saves] Online games are not saved (SUPABASE_AUTOSAVE_ENABLED is off)."
    );
  }

  server.listen(PORT, "0.0.0.0", () => {
    const buildInfo = getBackendBuildInfo();
    console.log(`Server listening on port ${PORT}`);
    console.log(
      FRONTEND_DIST_DIR
        ? `[Startup] Serving frontend from ${FRONTEND_DIST_DIR}`
        : "[Startup] No frontend build found; serving the API only"
    );
    console.log(
      `[Startup] Backend build: ${buildInfo.commitHash} ${
        buildInfo.commitUnixTs != null
          ? `@ ${buildInfo.commitUnixTs}`
          : "(ts n/a)"
      }`
    );

    // Log environment variables
    console.log(`[Environment] Configuration:`);
    const envVarsInfo = getEnvironmentVariablesInfo();
    envVarsInfo.forEach(({ key, isSet }) => {
      console.log(`  ${key} ${isSet ? "(set)" : "(default)"}`);
    });
  });
}

startServer().catch((error) => {
  console.error("[Startup] Failed to start server", error);
  process.exit(1);
});

import { spawn } from "node:child_process";
import { setTimeout } from "node:timers/promises";

const children = [];
let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill("SIGTERM");
  process.exitCode = code;
}
process.on("SIGTERM", () => stop(0));
process.on("SIGINT", () => stop(130));

function start(args, env) {
  const child = spawn(process.execPath, args, {
    stdio: "inherit",
    env: { ...process.env, ...env },
  });
  children.push(child);
  child.on("error", (error) => {
    console.error(error);
    stop(1);
  });
  child.on("exit", () => {
    if (!stopping) stop(1);
  });
}

start(["backend/dist/backend/src/index.js"], {
  PORT: "3012",
  SUPABASE_IDENTITY_ENABLED: "false",
  SUPABASE_AUTOSAVE_ENABLED: "false",
});
start(
  [
    "frontend/node_modules/vite/bin/vite.js",
    "preview",
    "frontend",
    "--outDir",
    "../test-artifacts/lighthouse-build",
    "--host",
    "127.0.0.1",
    "--port",
    "5180",
    "--strictPort",
  ],
  { VITE_SERVER_URL: "http://127.0.0.1:3012" }
);

for (let attempt = 0; attempt < 100 && !stopping; attempt += 1) {
  try {
    // Readiness probes for the loopback audit servers started above.
    const responses = await Promise.all([
      // nosemgrep: typescript.react.security.react-insecure-request.react-insecure-request
      fetch("http://127.0.0.1:3012/healthz", {
        signal: AbortSignal.timeout(500),
      }),
      // nosemgrep: typescript.react.security.react-insecure-request.react-insecure-request
      fetch("http://127.0.0.1:5180/", { signal: AbortSignal.timeout(500) }),
    ]);
    if (responses.every((response) => response.ok)) {
      console.log("Audit servers ready");
      break;
    }
  } catch {
    /* Servers are still starting. */
  }
  if (attempt === 99) {
    console.error("Audit servers failed to start");
    stop(1);
  }
  await setTimeout(200);
}

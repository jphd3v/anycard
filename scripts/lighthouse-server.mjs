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

let backendReady = false;
const backend = spawn(
  process.execPath,
  [
    "scripts/convex-test-backend.mjs",
    "--port",
    "3012",
    "--site-port",
    "3022",
    "--dir",
    "test-artifacts/lighthouse-backend",
  ],
  { stdio: ["ignore", "pipe", "inherit"], env: process.env }
);
children.push(backend);
backend.stdout.on("data", (chunk) => {
  process.stdout.write(chunk);
  if (String(chunk).includes("ready: ")) backendReady = true;
});
backend.on("error", (error) => {
  console.error(error);
  stop(1);
});
backend.on("exit", () => {
  if (!stopping) stop(1);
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
  {}
);

for (let attempt = 0; attempt < 600 && !stopping; attempt += 1) {
  try {
    // Readiness probe for the loopback audit server started above.
    // nosemgrep: typescript.react.security.react-insecure-request.react-insecure-request
    const page = await fetch("http://127.0.0.1:5180/", {
      signal: AbortSignal.timeout(500),
    });
    if (backendReady && page.ok) {
      console.log("Audit servers ready");
      break;
    }
  } catch {
    /* Servers are still starting. */
  }
  if (attempt === 599) {
    console.error("Audit servers failed to start");
    stop(1);
  }
  await setTimeout(200);
}

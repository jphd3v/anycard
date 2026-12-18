// Deploys to the production Convex deployment: the functions, the web app
// (Convex static hosting), then a rebuild of unfinished games with the
// current rules (docs/adr/0006). Run `npm run convex:setup -- prod` once first.
// Replaces `npm run deploy` (Render) at cutover.

import { execFileSync } from "node:child_process";

const run = (command, args) =>
  execFileSync(command, args, { stdio: "inherit" });

run("node", ["scripts/convex-rules.mjs"]);
run("npx", [
  "@convex-dev/static-hosting",
  "deploy",
  "--dist",
  "frontend/dist",
  "--build-command",
  "npm --prefix frontend run build",
]);
run("npx", ["convex", "run", "--prod", "maintenance:rebuildUnfinished", "{}"]);

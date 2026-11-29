/// <reference lib="webworker" />
import type { FromWorker, ToWorker } from "../connection/localProtocol";
import { configureGameData } from "../../../backend/src/game-data.js";
import { bundledGameData } from "./bundledGameData";
import { createLocalTable } from "./localTable";
import { indexedDbSaveStore } from "./saveStore";

// Every game's files, bundled as text: rules/<rulesId>/<fileName>. Pictures
// (a game's preview) are not the engine's and stay out.
const rulesFiles = import.meta.glob<string>("../../../rules/*/*.{json,md}", {
  query: "?raw",
  import: "default",
  eager: true,
});

configureGameData(bundledGameData(rulesFiles, "../../../rules"));

declare const self: DedicatedWorkerGlobalScope;
const post = (message: FromWorker) => self.postMessage(message);

const table = createLocalTable(
  (name, payload) => post({ kind: "event", name, payload }),
  { saves: indexedDbSaveStore() }
);

self.addEventListener("message", (event: MessageEvent<ToWorker>) => {
  const message = event.data;
  if (message.kind === "send") {
    table.command(message.name, message.args);
    return;
  }
  let payload: unknown;
  try {
    payload = table.request(message.name, message.payload);
  } catch (err) {
    // An ack that fails validation rejects the request on the page.
    console.error("[local] Request failed", message.name, err);
  }
  post({ kind: "ack", id: message.id, payload });
});

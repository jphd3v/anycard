import { expect, test } from "@playwright/test";
import {
  assertNoConsoleErrors,
  playWithBots,
  trackConsoleMessages,
} from "./helpers";

test.use({
  launchOptions: {
    args: ["--mute-audio", "--autoplay-policy=user-gesture-required"],
  },
});

declare global {
  interface Window {
    audioWatch: {
      context?: AudioContext;
      starts: number[];
    };
  }
}

function watchAudio() {
  window.audioWatch = { starts: [] };
  window.AudioContext = class extends AudioContext {
    constructor(options?: AudioContextOptions) {
      super(options);
      window.audioWatch.context = this;
    }
  };
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (...args) {
    if (this.buffer) window.audioWatch.starts.push(args[1] ?? 0);
    start.apply(this, args);
  };
}

test("saved silence applies on Home and the offline table resumes only fresh sounds", async ({
  page,
}) => {
  const messages = trackConsoleMessages(page);
  await page.addInitScript(watchAudio);
  await page.addInitScript(() =>
    localStorage.setItem("sound-enabled", "false")
  );
  await page.goto("/?offline=1");
  const state = () => page.evaluate(() => window.audioWatch.context?.state);
  const starts = () => page.evaluate(() => window.audioWatch.starts);
  await page.getByTestId("account-button").click();
  const sounds = page.getByRole("switch", { name: "Sounds" });
  await expect(sounds).not.toBeChecked();
  expect(await state()).toBeUndefined();
  await sounds.press("Space");
  await expect(sounds).toBeChecked();
  await expect.poll(state).toBe("running");
  await page.keyboard.press("Escape");
  await page.getByTestId("game-tile:briscola").click();
  await playWithBots(page);
  await expect.poll(async () => (await starts()).length).toBeGreaterThan(2);
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await expect.poll(state).toBe("suspended");
  const paused = await starts();
  await expect(page.getByTestId("game-table")).toHaveAttribute(
    "data-table-settled",
    "true",
    { timeout: 30000 }
  );
  expect(await starts()).toEqual(paused);
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await expect.poll(state).toBe("running");
  expect(await starts()).toEqual(paused);
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  await expect
    .poll(async () => (await starts()).length)
    .toBeGreaterThan(paused.length);
  assertNoConsoleErrors(messages);
});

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
      tracks: Set<HTMLMediaElement>;
      starts: number[];
    };
  }
}

function watchAudio() {
  window.audioWatch = { starts: [], tracks: new Set() };
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    window.audioWatch.tracks.add(this);
    return play.call(this);
  };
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

test("music plays independently, resumes in place and keeps its level", async ({
  page,
}) => {
  const messages = trackConsoleMessages(page);
  await page.addInitScript(watchAudio);
  const tracks = () => page.evaluate(() => window.audioWatch.tracks.size);
  const position = () =>
    page.evaluate(() => [...window.audioWatch.tracks][0]?.currentTime ?? 0);
  const paused = () =>
    page.evaluate(() => [...window.audioWatch.tracks][0]?.paused);
  const music = page.getByRole("switch", { name: "Music", exact: true });
  const volume = page.getByRole("slider", { name: "Music volume" });
  await page.goto("/?offline=1");
  await page.getByTestId("account-button").click();
  await expect(music).not.toBeChecked();
  await expect(volume).toHaveCount(0);
  expect(await tracks()).toBe(0);
  await music.press("Space");
  await expect.poll(position).toBeGreaterThan(0.2);
  await volume.press("ArrowRight");
  await expect(volume).toHaveValue("26");
  await expect
    .poll(() => page.evaluate(() => [...window.audioWatch.tracks][0].volume))
    .toBe(0.26);
  await page.getByRole("switch", { name: "Sounds" }).click();
  await page.keyboard.press("Escape");
  await page.getByTestId("game-tile:briscola").click();
  await playWithBots(page);
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await expect.poll(paused).toBe(true);
  const at = await position();
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await expect.poll(position).toBeGreaterThan(at);
  expect(await tracks()).toBe(1);
  expect(await page.evaluate(() => [...window.audioWatch.tracks][0].loop)).toBe(
    true
  );
  await page.goto("/?offline=1");
  await page.getByTestId("account-button").click();
  await expect(music).toBeChecked();
  await expect(volume).toHaveValue("26");
  await expect.poll(position).toBeGreaterThan(0);
  expect(
    await page.evaluate(() => window.audioWatch.context?.state)
  ).toBeUndefined();
  await music.click();
  await expect.poll(paused).toBe(true);
  assertNoConsoleErrors(messages);
});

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

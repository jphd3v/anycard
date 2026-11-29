import { execFileSync } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";

const app = "io.github.jphd3v.anycard.local";
const artifacts = "test-artifacts/android-offline";
const adb = (...args) => execFileSync("adb", args, { encoding: "utf8" }).trim();
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const airplane = adb("shell", "cmd", "connectivity", "airplane-mode");
if (!adb("get-serialno").startsWith("emulator-")) {
  throw new Error("The offline test requires an Android emulator");
}
let browser;
let page;
let port;
let moveType;

async function connect() {
  for (let i = 0; i < 30; i += 1) {
    let pid;
    try {
      pid = adb("shell", "pidof", app);
    } catch {
      await pause(1000);
      continue;
    }
    if (pid) {
      try {
        port = adb(
          "forward",
          "tcp:0",
          `localabstract:webview_devtools_remote_${pid}`
        );
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
        page = browser.contexts()[0].pages()[0];
        if (page) return;
      } catch {
        if (port) adb("forward", "--remove", `tcp:${port}`);
      }
    }
    await pause(1000);
  }
  throw new Error("Debug WebView did not become available");
}

async function disconnect() {
  if (browser) await browser.close();
  browser = undefined;
  // The forward goes away by itself when the app's process ends, and a
  // failed removal here would hide the test's own error.
  if (port) {
    try {
      adb("forward", "--remove", `tcp:${port}`);
    } catch {
      // already removed
    }
  }
  port = undefined;
}

async function shot(name) {
  await page.screenshot({ path: `${artifacts}/${name}.png` });
}

async function settled() {
  await expect(page.getByTestId("game-table")).toHaveAttribute(
    "data-table-settled",
    "true",
    { timeout: 30000 }
  );
}

async function seen() {
  await settled();
  const faces = await page
    .getByTestId("pile:P1-hand")
    .locator("img[alt]")
    .evaluateAll((images) =>
      images
        .map((image) => image.alt)
        .filter((alt) => alt !== "Face-down card")
        .sort()
    );
  await expect(faces).toHaveLength(3);
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  const deck = await page.getByTestId("menu-pile-count:deck").textContent();
  await page
    .getByTestId("game-menu")
    .getByRole("button", { name: "Close", exact: true })
    .click();
  return { faces, deck };
}

async function playCard() {
  const hand = page.getByTestId("pile:P1-hand");
  const playable = hand.locator('[data-testid^="card:"].cursor-pointer');
  await expect(playable.first()).toBeVisible({ timeout: 30000 });
  const id = await playable.first().getAttribute("data-testid");
  const card = hand.getByTestId(id);
  await card.click({ position: { x: 8, y: 8 }, force: true });
  await expect(card).toHaveAttribute("data-selected", "true");
  await page.getByTestId("pile:trick").click();
  await expect(card).toHaveCount(0, { timeout: 30000 });
  await expect(playable.first()).toBeVisible({ timeout: 30000 });
}

try {
  await mkdir(artifacts, { recursive: true });
  adb("shell", "cmd", "connectivity", "airplane-mode", "enable");
  if (adb("shell", "cmd", "connectivity", "airplane-mode") !== "enabled") {
    throw new Error("Airplane mode did not turn on");
  }
  await expect
    .poll(
      () =>
        adb("shell", "dumpsys", "connectivity").includes(
          "Active default network: none"
        ),
      {
        timeout: 15000,
        message: "The device still has an active default network",
      }
    )
    .toBe(true);
  adb("shell", "am", "force-stop", app);
  adb("shell", "monkey", "-p", app, "1");
  await connect();
  await expect(page.getByTestId("game-tile:briscola")).toBeVisible({
    timeout: 30000,
  });
  await shot("launch");
  moveType = await page.evaluate(() => {
    const previous = globalThis.localStorage.getItem("move-type");
    globalThis.localStorage.setItem("move-type", JSON.stringify("click"));
    return previous;
  });
  await page.reload();
  await expect(page.getByTestId("game-tile:briscola")).toBeVisible({
    timeout: 30000,
  });
  await page.getByTestId("game-tile:briscola").click();
  await page.getByTestId("play").click();
  await expect(
    page
      .getByTestId("pile:P1-hand")
      .locator('[data-testid^="card:"].cursor-pointer')
      .first()
  ).toBeVisible({ timeout: 30000 });
  await shot("dealt");
  await playCard();
  const before = await seen();
  await shot("after-move");
  await disconnect();
  adb("shell", "am", "force-stop", app);
  adb("shell", "monkey", "-p", app, "1");
  await connect();
  await page
    .getByRole("region", { name: "Continue" })
    .getByRole("button", { name: "Continue" })
    .click({ timeout: 30000 });
  await expect(
    page
      .getByTestId("pile:P1-hand")
      .locator('[data-testid^="card:"].cursor-pointer')
      .first()
  ).toBeVisible({ timeout: 30000 });
  await expect.poll(seen, { timeout: 30000 }).toEqual(before);
  await shot("resumed");
  await playCard();
  await shot("after-resume-move");
  console.log(
    "PASS: launch, bot game, move, airplane mode, force-stop and resume"
  );
} catch (error) {
  if (page && !page.isClosed()) await shot("failure").catch(() => {});
  throw error;
} finally {
  if (moveType !== undefined && page && !page.isClosed()) {
    await page
      .evaluate((previous) => {
        if (previous === null) globalThis.localStorage.removeItem("move-type");
        else globalThis.localStorage.setItem("move-type", previous);
      }, moveType)
      .catch(() => {});
  }
  await disconnect();
  adb(
    "shell",
    "cmd",
    "connectivity",
    "airplane-mode",
    airplane === "enabled" ? "enable" : "disable"
  );
}

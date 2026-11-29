import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test, expect, type Locator, type Page } from "@playwright/test";
import { openGameMenu, waitForSettledTable, playWithBots } from "./helpers";

// Tests: frontend/src/components/Home/Sheet.tsx, frontend/src/components/GameMenu.tsx

test.use({
  reducedMotion: "reduce",
  viewport: { width: 360, height: 740 },
});

const axeSource = readFileSync(
  createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
  "utf8"
);

const MIN_TARGET = 44;

/**
 * Interactive controls a finger can hit; a radio is hit through its label.
 * Links inside running text (rules prose) are exempt, as in WCAG 2.5.8.
 */
const TARGETS =
  'button, a[href]:not(p a, li a), [role="button"], [role="switch"], label:has(input[type="radio"]), label:has(input[type="checkbox"])';

async function undersizedTargets(scope: Locator): Promise<string[]> {
  return scope.locator(TARGETS).evaluateAll((elements, min) => {
    return elements.flatMap((element) => {
      const rect = element.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return [];
      if (rect.width >= min - 0.5 && rect.height >= min - 0.5) return [];
      const name = (element.textContent ?? "").trim().slice(0, 40);
      const label = element.getAttribute("aria-label") ?? "";
      return [
        `${element.tagName.toLowerCase()} "${label || name}" ${Math.round(rect.width)}x${Math.round(rect.height)}`,
      ];
    });
  }, MIN_TARGET);
}

async function expectTouchTargets(scope: Locator) {
  await expect(scope).toBeVisible();
  expect(await undersizedTargets(scope)).toEqual([]);
}

async function expectNoAccessibilityViolations(page: Page) {
  await page.addScriptTag({ content: axeSource });
  const violations = await page.evaluate(async () => {
    const result = await window.axe.run(document, {
      runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
    });
    return result.violations.map(
      (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`
    );
  });
  expect(violations).toEqual([]);
}

declare global {
  interface Window {
    axe: AxeApi;
  }
}

type AxeApi = {
  run(
    context: Document,
    options: { runOnly: string[] }
  ): Promise<{
    violations: { id: string; nodes: { target: string[] }[] }[];
  }>;
};

for (const scheme of ["dark"] as const) {
  test(`menu sheets have 44px targets and pass the accessibility audit in ${scheme}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto("/?offline=1");

    // A kept game makes "All your games" appear on Home.
    await page.getByTestId("game-tile:briscola").click();
    await playWithBots(page);
    await waitForSettledTable(page);

    await openGameMenu(page);
    const gameMenu = page.getByTestId("game-menu");
    await expectTouchTargets(gameMenu);
    await expectNoAccessibilityViolations(page);
    await gameMenu.getByRole("button", { name: "Deal a new hand" }).click();
    const ask = page.getByRole("dialog", { name: "Deal a new hand?" });
    await expectTouchTargets(ask);
    await expectNoAccessibilityViolations(page);
    await ask.getByRole("button", { name: "Cancel" }).click();
    await gameMenu
      .getByRole("button", { name: "Game log", exact: true })
      .click();
    const log = page.getByRole("dialog", { name: "Game log" });
    await log.getByText("Details", { exact: true }).click();
    // Measured once the opening details have finished growing in.
    await log.evaluate((el) =>
      Promise.allSettled(
        el.getAnimations({ subtree: true }).map((a) => a.finished)
      )
    );
    await expectTouchTargets(log);
    await expectNoAccessibilityViolations(page);
    await log.getByRole("button", { name: "Close" }).click();
    await gameMenu.getByRole("button", { name: /Back to Home/ }).click();

    const home = page.getByTestId("home");
    await expectTouchTargets(home);
    await expectNoAccessibilityViolations(page);

    await page.getByTestId("all-my-games").click();
    await expectTouchTargets(page.getByTestId("my-games-sheet"));
    await page.keyboard.press("Escape");

    await page.getByTestId("game-tile:briscola").click();
    const gameSheet = page.getByTestId("game-sheet");
    await expectTouchTargets(gameSheet);
    await expectNoAccessibilityViolations(page);

    await page.getByTestId("how-to-play").click();
    await expectTouchTargets(page.getByTestId("rules-sheet"));
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");

    await page.getByTestId("account-button").click();
    const settings = page.getByTestId("settings-sheet");
    await expectTouchTargets(settings);
    await expectNoAccessibilityViolations(page);
  });
}

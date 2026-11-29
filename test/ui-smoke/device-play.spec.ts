import { test, expect } from "@playwright/test";
import {
  assertNoConsoleErrors,
  goToLobby,
  trackConsoleMessages,
} from "./helpers";

/**
 * A build with a server, for someone who is not in the family: the server
 * is made to say that sign-in is on and they are not a member, and Play must
 * run the game against bots on the device, sending nothing of it to the
 * server.
 */
test("not in the family, Play runs a game against bots on the device", async ({
  page,
}) => {
  const errors = trackConsoleMessages(page);
  const sentToServer: string[] = [];
  await page.routeWebSocket(/socket\.io/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((message) => {
      sentToServer.push(String(message));
      server.send(message);
    });
    server.onMessage((message) => {
      // A socket.io event frame: 42["family:status",{...}]
      if (String(message).startsWith('42["family:status"')) {
        ws.send('42["family:status",{"required":true,"member":false}]');
        return;
      }
      ws.send(message);
    });
  });

  await goToLobby(page);
  await page.getByTestId("game-tile:briscola").click();
  await expect(page.getByTestId("game-sheet")).not.toContainText("family");
  await page.getByTestId("play").click();

  await expect(page).toHaveURL(/\/briscola\/local-/, { timeout: 20000 });
  await expect(
    page.locator('[data-testid="pile:P1-hand"] [data-testid^="card:"]').first()
  ).toBeVisible({ timeout: 20000 });
  expect(
    sentToServer.filter((m) => /"game:(start|join|intent)"/.test(m))
  ).toEqual([]);
  assertNoConsoleErrors(errors);
});

import { execFileSync } from "node:child_process";
import { test, expect, type Browser, type Page } from "@playwright/test";
import { ConvexHttpClient } from "convex/browser";
import { chooseCard, waitForSettledTable } from "../ui-smoke/helpers";

/**
 * Two family members play one online game on a Convex deployment: sign in
 * with an email code, join with the family code, see each other, open a table
 * and join it from Home, play, and reload to find the same table. A third
 * account, signed in without the family code, is refused: its lobby and game
 * lookups and a game command.
 *
 * The accounts use addresses on the reserved test domain: their codes are not
 * emailed but read with `npx convex run`, which needs your Convex login. The
 * accounts and their game are removed after the run.
 *
 *   ONLINE_BASE_URL     the web address (https://<name>.convex.site)
 *   FAMILY_CODE         the deployment's family code
 *   ONLINE_CONVEX_ARGS  which deployment `npx convex run` picks, such as
 *                       `--prod` (default: the CLI's selected deployment)
 *   ONLINE_CONVEX_URL   the API address, if not the web address with
 *                       `.convex.site` replaced by `.convex.cloud`
 */

const env = (name: string): string => {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Set ${name}; see docs/deploy.md`);
  return value;
};
const BASE_URL = env("ONLINE_BASE_URL").replace(/\/+$/, "");
const FAMILY_CODE = env("FAMILY_CODE");
const CONVEX_ARGS = (process.env.ONLINE_CONVEX_ARGS ?? "")
  .split(/\s+/)
  .filter(Boolean);
const CONVEX_URL = (
  process.env.ONLINE_CONVEX_URL?.trim() ||
  BASE_URL.replace(".convex.site", ".convex.cloud").replace(":3211", ":3210")
).replace(/\/+$/, "");

const RULES_ID = "briscola";
const MOVES = 4;
const run = Date.now().toString(36).slice(-6);

type Member = { seat: string; email: string; name: string };
const members: Member[] = [
  {
    seat: "P1",
    email: `check-${run}-a@anycard.test`,
    name: `Check A ${run}`,
  },
  {
    seat: "P2",
    email: `check-${run}-b@anycard.test`,
    name: `Check B ${run}`,
  },
  { seat: "", email: `check-${run}-c@anycard.test`, name: `Check C ${run}` },
];

function convexRun(name: string, args: unknown): unknown {
  const output = execFileSync(
    "npx",
    ["convex", "run", ...CONVEX_ARGS, name, JSON.stringify(args)],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }
  );
  const last = output.trim().split("\n").pop();
  return last ? JSON.parse(last) : null;
}

function signInCode(email: string): string {
  const code = convexRun("testInbox:latest", { email });
  if (typeof code !== "string") throw new Error("No sign-in code was sent");
  return code;
}

async function openPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.addInitScript(() => {
    window.localStorage.setItem("move-type", JSON.stringify("click"));
  });
  return page;
}

/** Signs in through the app's own form, up to the family code. */
async function signIn(page: Page, member: Member): Promise<void> {
  // A new player: the welcome's family way in opens sign-in.
  await page.goto("/");
  await page.getByTestId("welcome-family").click();
  await page.locator("#account-email").fill(member.email);
  await page.getByRole("button", { name: "Email me a code" }).click();
  await expect(page.locator("#account-code")).toBeVisible();

  await page.locator("#account-code").fill(signInCode(member.email));
  // Home has its own Sign in buttons; this is the form's.
  await page
    .getByTestId("sign-in-sheet")
    .getByRole("button", { name: "Sign in", exact: true })
    .click();
  await expect(page.locator("#family-code")).toBeVisible();
}

async function enterFamilyCode(page: Page, member: Member, code: string) {
  await page.locator("#family-code").fill(code);
  await page.locator("#family-name").fill(member.name);
  await page.getByRole("button", { name: "Join the family" }).click();
}

async function signInAndJoin(page: Page, member: Member): Promise<void> {
  await signIn(page, member);
  await enterFamilyCode(page, member, FAMILY_CODE);
  await expect(page.locator("#family-code")).toHaveCount(0);
}

async function accessToken(page: Page): Promise<string> {
  const token = await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) =>
      k.startsWith("__convexAuthJWT")
    );
    return key ? localStorage.getItem(key) : null;
  });
  if (!token) throw new Error("No sign-in session in the page");
  return token;
}

/** The error code a call is refused with, or null if it went through. */
async function refusalOf(
  token: string,
  call: (client: ConvexHttpClient) => Promise<unknown>
): Promise<string | null> {
  const client = new ConvexHttpClient(CONVEX_URL);
  client.setAuth(token);
  try {
    await call(client);
    return null;
  } catch (error) {
    const data = (error as { data?: { code?: string } }).data;
    return data?.code ?? String(error);
  }
}

function hand(page: Page, seat: string) {
  return page
    .getByTestId(`pile:${seat}-hand`)
    .locator('[data-testid^="card:"]');
}

async function handIds(page: Page, seat: string): Promise<string[]> {
  return hand(page, seat).evaluateAll((cards) =>
    cards.map((card) => card.getAttribute("data-testid")!)
  );
}

/** Whoever's turn it is plays a card to the trick. */
async function playOneCard(players: { page: Page; seat: string }[]) {
  let mover: { page: Page; seat: string } | undefined;
  await expect
    .poll(
      async () => {
        for (const player of players) {
          const playable = hand(player.page, player.seat).and(
            player.page.locator(".cursor-pointer")
          );
          if ((await playable.count()) > 0) {
            mover = player;
            return true;
          }
        }
        return false;
      },
      { timeout: 30000, message: "neither seat could play a card" }
    )
    .toBe(true);
  const { page, seat } = mover!;
  // A click while the table still animates the last move is lost.
  await waitForSettledTable(page);
  const cardId = await hand(page, seat)
    .and(page.locator(".cursor-pointer"))
    .first()
    .getAttribute("data-testid");
  const card = page
    .getByTestId(`pile:${seat}-hand`)
    .locator(`[data-testid="${cardId}"]`);
  await chooseCard(card);
  await page.getByTestId("pile:trick").click();
  await expect(card).toHaveCount(0);
}

let gameId: string | null = null;

test.afterAll(() => {
  convexRun("testInbox:forget", { emails: members.map((m) => m.email) });
});

test("two family members play an online game that survives a reload", async ({
  browser,
}) => {
  console.log(`Checking ${BASE_URL}`);
  const [hostMember, guestMember, outsiderMember] = members as [
    Member,
    Member,
    Member,
  ];
  const host = await openPage(browser);
  const guest = await openPage(browser);

  await signInAndJoin(host, hostMember);
  await signInAndJoin(guest, guestMember);

  // Presence: each sees the other online on Home.
  await expect(
    host.getByTestId(`family-online:${guestMember.name}`)
  ).toBeVisible();
  await guest.goto("/");
  await expect(
    guest.getByTestId(`family-online:${hostMember.name}`)
  ).toBeVisible();

  // The host opens a family table in their seat; the guest finds it under
  // Open tables on Home and sits down, and the full table deals itself.
  await host.getByTestId(`game-tile:${RULES_ID}`).click();
  // Play seats the host in the first seat.
  await host.getByTestId("play").click();
  await expect(host.getByTestId("fill-with-bots")).toBeVisible();
  gameId = new URL(host.url()).pathname.split("/")[2] || null;
  expect(gameId, "the game id").toBeTruthy();

  await guest.goto("/");
  await guest.getByTestId(`join-table:${gameId}`).click();
  await expect(host.getByTestId("fill-with-bots")).toHaveCount(0);

  // An outsider signs in but lacks the family code: the backend refuses it.
  const outsider = await openPage(browser);
  await signIn(outsider, outsiderMember);
  await enterFamilyCode(outsider, outsiderMember, `not-${FAMILY_CODE}`);
  await expect(outsider.getByText(/family code isn't right/)).toBeVisible();
  const outsiderToken = await accessToken(outsider);
  const refused = (call: (c: ConvexHttpClient) => Promise<unknown>) =>
    refusalOf(outsiderToken, call);
  const outsiderClient = new ConvexHttpClient(CONVEX_URL);
  outsiderClient.setAuth(outsiderToken);
  expect(
    (await outsiderClient.query(
      "lobby:openTables" as never,
      {} as never
    )) as unknown,
    "open tables for a non-member"
  ).toEqual([]);
  expect(
    (await outsiderClient.query(
      "games:view" as never,
      { gameId } as never
    )) as unknown,
    "a game's view"
  ).toMatchObject({ ok: false, code: "family-required" });
  expect(
    await refused((c) =>
      c.mutation("games:reset" as never, { gameId } as never)
    ),
    "a game command"
  ).toBe("family-required");
  const hostToken = await accessToken(host);
  expect(
    await refusalOf(hostToken, (c) =>
      c.query("lobby:openTables" as never, {} as never)
    ),
    "open tables, member"
  ).toBeNull();

  const players = [
    { page: host, seat: hostMember.seat },
    { page: guest, seat: guestMember.seat },
  ];
  for (let move = 0; move < MOVES; move += 1) await playOneCard(players);

  // Reconnect: the guest reloads and gets the same seat and the same cards.
  await expect(hand(guest, guestMember.seat).first()).toBeVisible();
  await waitForSettledTable(guest);
  const before = await handIds(guest, guestMember.seat);
  await guest.reload();
  await expect(hand(guest, guestMember.seat).first()).toBeVisible({
    timeout: 30000,
  });
  await waitForSettledTable(guest);
  expect(await handIds(guest, guestMember.seat)).toEqual(before);

  // The game goes on after the reload.
  await playOneCard(players);
});

import { test, expect, type Browser, type Page } from "@playwright/test";
import { z } from "zod";
import { SavedGameSchema } from "../../shared/schemas.js";
import { chooseCard, waitForSettledTable } from "../ui-smoke/helpers";

/**
 * Two family members play one online game on a deployed server: sign in with
 * an email code, join with the family code, see each other, open a table and
 * join it from Home, play, reload and find the same table, and the game and
 * who sits where are saved in anycard.games and anycard.game_players.
 * A third account, signed in without the family code, is refused: its code,
 * the game lookups and a game command over the socket.
 *
 * The accounts are made for this run through Supabase's admin API and
 * deleted after it, with their game. Codes come from the admin API too, so no
 * e-mail is sent; the app's own code request is answered here after checking
 * it carries the redirect the shared e-mail templates branch on.
 */

const env = (name: string): string => {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Set ${name}; see docs/deploy.md`);
  return value;
};
const BASE_URL = env("ONLINE_BASE_URL").replace(/\/+$/, "");
const SUPABASE_URL = env("SUPABASE_URL").replace(/\/+$/, "");
const SECRET_KEY = env("SUPABASE_SECRET_KEY");
const FAMILY_CODE = env("FAMILY_CODE");
const EMAIL_REDIRECT = process.env.ONLINE_EMAIL_REDIRECT?.trim() || BASE_URL;

const RULES_ID = "briscola";
const MOVES = 4;
const run = Date.now().toString(36).slice(-6);

type Member = { seat: string; email: string; name: string; userId?: string };
const members: Member[] = [
  {
    seat: "P1",
    email: `anycard-check-${run}-a@example.com`,
    name: `Check A ${run}`,
  },
  {
    seat: "P2",
    email: `anycard-check-${run}-b@example.com`,
    name: `Check B ${run}`,
  },
  {
    seat: "",
    email: `anycard-check-${run}-c@example.com`,
    name: `Check C ${run}`,
  },
];

async function supabase(
  path: string,
  init: RequestInit = {}
): Promise<unknown> {
  const response = await fetch(`${SUPABASE_URL}${path}`, {
    ...init,
    headers: {
      apikey: SECRET_KEY,
      "Content-Type": "application/json",
      ...init.headers,
    },
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(
      `${init.method ?? "GET"} ${path}: ${response.status} ${text}`
    );
  }
  return text ? JSON.parse(text) : null;
}

async function createAccount(member: Member): Promise<void> {
  const user = z.object({ id: z.string() }).parse(
    await supabase("/auth/v1/admin/users", {
      method: "POST",
      body: JSON.stringify({ email: member.email, email_confirm: true }),
    })
  );
  member.userId = user.id;
}

async function signInCode(email: string): Promise<string> {
  const link = z
    .object({
      email_otp: z.string().optional(),
      properties: z.object({ email_otp: z.string() }).optional(),
    })
    .parse(
      await supabase("/auth/v1/admin/generate_link", {
        method: "POST",
        body: JSON.stringify({ type: "magiclink", email }),
      })
    );
  const code = link.email_otp ?? link.properties?.email_otp;
  if (!code) throw new Error("No sign-in code returned");
  return code;
}

async function savedGame(gameId: string) {
  const rows = z
    .array(z.object({ save: SavedGameSchema }))
    .parse(
      await supabase(
        `/rest/v1/games?id=eq.${encodeURIComponent(gameId)}&select=save`,
        { headers: { "Accept-Profile": "anycard" } }
      )
    );
  return rows[0]?.save ?? null;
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
  let requestedRedirect: string | null = null;
  await page.route(`${SUPABASE_URL}/auth/v1/otp**`, async (route) => {
    requestedRedirect = new URL(route.request().url()).searchParams.get(
      "redirect_to"
    );
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: "{}",
    });
  });

  // A new player: the welcome's family way in opens sign-in.
  await page.goto("/");
  await page.getByTestId("welcome-family").click();
  await page.locator("#account-email").fill(member.email);
  await page.getByRole("button", { name: "Email me a code" }).click();
  await expect(page.locator("#account-code")).toBeVisible();
  expect(requestedRedirect, "the code request's redirect").toBe(EMAIL_REDIRECT);

  await page.locator("#account-code").fill(await signInCode(member.email));
  // Home has its own Sign in buttons; this is the form's.
  await page
    .getByTestId("sign-in-sheet")
    .getByRole("button", { name: "Sign in", exact: true })
    .click();
  await expect(page.locator("#family-code")).toBeVisible();
  await page.unroute(`${SUPABASE_URL}/auth/v1/otp**`);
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
      /^sb-.*-auth-token$/.test(k)
    );
    return key
      ? (JSON.parse(localStorage.getItem(key)!).access_token as string)
      : null;
  });
  if (!token) throw new Error("No sign-in session in the page");
  return token;
}

async function statusOf(path: string, token: string | null): Promise<number> {
  const response = await fetch(`${BASE_URL}${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  return response.status;
}

/**
 * Connects over socket.io's wire protocol, as the app does, sends one event
 * and resolves with the code of the first `game:error` the server sends back,
 * or null if none comes.
 */
function socketErrorFor(
  token: string,
  event: string,
  payload: unknown
): Promise<string | null> {
  const url = `${BASE_URL.replace(/^http/, "ws")}/socket.io/?EIO=4&transport=websocket`;
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const done = (code: string | null) => {
      clearTimeout(timer);
      socket.close();
      resolve(code);
    };
    const timer = setTimeout(() => done(null), 10000);
    socket.onerror = () => {
      clearTimeout(timer);
      reject(new Error(`Socket to ${url} failed`));
    };
    socket.onmessage = ({ data }) => {
      const text = String(data);
      if (text === "2") socket.send("3");
      else if (text.startsWith("0"))
        socket.send(`40${JSON.stringify({ token })}`);
      else if (text.startsWith("40"))
        socket.send(`42${JSON.stringify([event, payload])}`);
      else if (text.startsWith("42")) {
        const [name, body] = JSON.parse(text.slice(2)) as [
          string,
          { code?: string },
        ];
        if (name === "game:error") done(body?.code ?? null);
      }
    };
  });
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
let hostToken: string | null = null;

test.afterAll(async () => {
  const problems: string[] = [];
  const attempt = async (what: string, action: () => Promise<unknown>) => {
    try {
      await action();
    } catch (error) {
      problems.push(`${what}: ${String(error)}`);
    }
  };
  if (gameId && hostToken) {
    await attempt("closing the game", async () => {
      const response = await fetch(`${BASE_URL}/active-games/${gameId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${hostToken}` },
      });
      if (!response.ok && response.status !== 404) {
        throw new Error(`${response.status} ${await response.text()}`);
      }
    });
  }
  if (gameId) {
    await attempt("deleting the save", () =>
      supabase(`/rest/v1/games?id=eq.${encodeURIComponent(gameId!)}`, {
        method: "DELETE",
        headers: { "Content-Profile": "anycard" },
      })
    );
  }
  for (const member of members) {
    if (member.userId) {
      await attempt(`deleting ${member.email}`, () =>
        supabase(`/auth/v1/admin/users/${member.userId}`, { method: "DELETE" })
      );
    }
  }
  if (problems.length > 0) {
    throw new Error(`Clean-up left things behind:\n${problems.join("\n")}`);
  }
});

test("two family members play an online game that survives a reload and is saved", async ({
  browser,
}) => {
  const config = (await (await fetch(`${BASE_URL}/config`)).json()) as {
    identityEnabled: boolean;
    backendCommitHash: string;
  };
  console.log(`Checking ${BASE_URL} at commit ${config.backendCommitHash}`);
  expect(config.identityEnabled, "sign-in is on").toBe(true);

  for (const member of members) await createAccount(member);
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
  hostToken = await accessToken(host);

  await guest.goto("/");
  await guest.getByTestId(`join-table:${gameId}`).click();
  await expect(host.getByTestId("fill-with-bots")).toHaveCount(0);

  // An outsider signs in but lacks the family code: the server refuses it.
  const outsider = await openPage(browser);
  await signIn(outsider, outsiderMember);
  await enterFamilyCode(outsider, outsiderMember, `not-${FAMILY_CODE}`);
  await expect(outsider.getByText(/family code isn't right/)).toBeVisible();
  const outsiderToken = await accessToken(outsider);
  expect(await statusOf("/active-games", null), "games, no token").toBe(401);
  expect(await statusOf("/active-games", outsiderToken), "games").toBe(403);
  expect(
    await statusOf(`/active-games/${gameId}`, outsiderToken),
    "game lookup"
  ).toBe(403);
  expect(await statusOf("/active-games", hostToken), "games, member").toBe(200);
  expect(
    await socketErrorFor(outsiderToken, "game:join", {
      gameId,
      rulesId: RULES_ID,
    }),
    "joining over the socket"
  ).toBe("family-required");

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

  // The game goes on after the reload, and every move is in the save.
  await playOneCard(players);
  await expect
    .poll(async () => (await savedGame(gameId!))?.moves.length ?? 0, {
      timeout: 30000,
      message: "moves in anycard.games",
    })
    .toBeGreaterThanOrEqual(MOVES + 1);
  const save = await savedGame(gameId!);
  expect(save?.rulesId).toBe(RULES_ID);
  expect(save?.bots).toEqual([]);

  // Each member's seat is kept with the game, for after a restart.
  const seated = z
    .array(z.object({ seat_id: z.string(), player_id: z.string() }))
    .parse(
      await supabase(
        `/rest/v1/game_players?game_id=eq.${encodeURIComponent(gameId!)}&select=seat_id,player_id&order=seat_id`,
        { headers: { "Accept-Profile": "anycard" } }
      )
    );
  expect(seated).toEqual([
    { seat_id: hostMember.seat, player_id: hostMember.userId },
    { seat_id: guestMember.seat, player_id: guestMember.userId },
  ]);
});

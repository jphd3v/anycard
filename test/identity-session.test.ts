import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIdentityState } from "../frontend/src/auth/identity.js";
import {
  createIdentitySession,
  describeIdentity,
  type IdentityPort,
} from "../frontend/src/session/identitySession.js";
import {
  appPathFromUrl,
  followIncomingUrl,
} from "../frontend/src/session/incomingLinks.js";
import {
  INVALID_CODE_MESSAGE,
  INVALID_EMAIL_MESSAGE,
  formatCodeSentMessage,
} from "../frontend/src/auth/messages.js";

function fakePort(overrides: Partial<IdentityPort> = {}) {
  let listener: ((identity: ClientIdentityState) => void) | null = null;
  const sent: string[] = [];
  const verified: { email: string; code: string }[] = [];
  const port: IdentityPort = {
    isAvailable: () => true,
    guestId: () => "guest-abcdef123456",
    subscribe: (next) => {
      listener = next;
      return () => {
        listener = null;
      };
    },
    sendEmailCode: async (email) => {
      sent.push(email);
    },
    verifyEmailCode: async (email, code) => {
      verified.push({ email, code });
    },
    signOut: async () => {},
    ...overrides,
  };
  return {
    port,
    sent,
    verified,
    emit: (identity: ClientIdentityState) => listener?.(identity),
  };
}

test("a sign-in code goes to the normalized address and the form waits for it", async () => {
  const { port, sent } = fakePort();
  const session = createIdentitySession(port);

  await session.sendCode("  Ada@Example.COM ", true);

  assert.deepEqual(sent, ["ada@example.com"]);
  assert.equal(session.getState().codeSentTo, "ada@example.com");
  assert.equal(
    session.getState().message,
    formatCodeSentMessage("ada@example.com")
  );
  assert.equal(session.getState().tone, "success");
  assert.equal(session.getState().busy, false);
});

test("the code is checked for the address it went to; a wrong one says so", async () => {
  const { port, verified } = fakePort();
  const session = createIdentitySession(port);
  await session.sendCode("ada@example.com", true);

  await session.verifyCode(" 482 913 ");
  assert.deepEqual(verified, [{ email: "ada@example.com", code: "482913" }]);

  const refusing = fakePort({
    verifyEmailCode: () =>
      Promise.reject(new Error("Token has expired or is invalid")),
  });
  const other = createIdentitySession(refusing.port);
  await other.sendCode("ada@example.com", true);
  await other.verifyCode("000000");
  assert.equal(other.getState().message, INVALID_CODE_MESSAGE);
  assert.equal(other.getState().codeSentTo, "ada@example.com");

  other.changeEmail();
  assert.equal(other.getState().codeSentTo, null);
});

test("sign-in refuses without a server, without an address, and explains provider errors", async () => {
  const { port } = fakePort({
    sendEmailCode: () => Promise.reject(new Error("Email has invalid format")),
  });
  const session = createIdentitySession(port);

  await session.sendCode("ada@example.com", false);
  assert.match(session.getState().message ?? "", /isn't available/);

  await session.sendCode("   ", true);
  assert.equal(session.getState().message, "Enter an email address first.");

  await session.sendCode("ada@", true);
  assert.equal(session.getState().message, INVALID_EMAIL_MESSAGE);
  assert.equal(session.getState().tone, "error");
});

test("signing in clears the form message; signing out reports failures", async () => {
  const { port, emit } = fakePort({
    signOut: () => Promise.reject(new Error("network down")),
  });
  const session = createIdentitySession(port);
  session.attach();
  await session.sendCode("", true);

  emit({ mode: "user", guestId: "g", userId: "u1", email: "ada@example.com" });
  assert.equal(session.getState().message, null);
  assert.equal(session.getState().identity.userId, "u1");

  assert.equal(await session.signOut(), "network down");
  assert.equal(session.getState().tone, "error");
});

test("a player shows as signed in only when the server accepts accounts", () => {
  const user: ClientIdentityState = {
    mode: "user",
    guestId: "guest-abcdef123456",
    userId: "u1",
    email: "ada@example.com",
  };
  assert.deepEqual(describeIdentity(user, true), {
    mode: "user",
    label: "ada@example.com",
  });
  assert.deepEqual(describeIdentity(user, false), {
    mode: "guest",
    label: "guest-123456",
  });
});

test("a link from outside the app is followed as a game path", () => {
  assert.equal(
    appPathFromUrl("https://anycard.test/durak/g1?keep=1"),
    "/durak/g1?keep=1"
  );
  assert.equal(appPathFromUrl("anycard://durak/g1"), null);

  const followed: string[] = [];
  const ports = {
    currentPath: () => "/",
    follow: (path: string) => followed.push(path),
  };
  followIncomingUrl("https://anycard.test/durak/g1", ports);
  followIncomingUrl("https://anycard.test/", ports);
  assert.deepEqual(followed, ["/durak/g1"]);
});

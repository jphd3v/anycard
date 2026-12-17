import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { withoutGitVariables } from "./git-env.js";

const driver = path.resolve("scripts/verify.mjs");

/**
 * Runs the driver with an npm stand-in that records each step and fails on
 * `failing`, in `cwd` (a git checkout) with extra driver arguments.
 */
function verify(failing: string, args: string[] = [], cwd?: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "anycard-verify-"));
  try {
    const log = path.join(dir, "steps.log");
    fs.writeFileSync(
      path.join(dir, "npm"),
      `#!/bin/sh\necho "$2" >> "${log}"\n[ "$2" = "${failing}" ] && exit 3\nexit 0\n`,
      { mode: 0o755 }
    );
    const result = spawnSync(process.execPath, [driver, ...args], {
      encoding: "utf8",
      // Outside any checkout unless given one, so a stand-in pass never
      // records this repository's commit as verified.
      cwd: cwd ?? dir,
      env: {
        ...withoutGitVariables(),
        PATH: `${dir}${path.delimiter}${process.env.PATH}`,
      },
    });
    const ran = fs.readFileSync(log, "utf8").trim().split("\n");
    return {
      status: result.status,
      output: result.stdout + result.stderr,
      ran,
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("verify stops at the first failing step and names it with its evidence", () => {
  const result = verify("test:ui-smoke");
  assert.equal(result.status, 3);
  assert.match(
    result.output,
    /verify failed at test:ui-smoke .*test-artifacts\/playwright-report/
  );
  assert.equal(result.ran.at(-1), "test:ui-smoke");
  assert.ok(!result.ran.includes("audit:lighthouse"));
});

test("verify runs the guard first and every step when all pass", () => {
  const result = verify("none");
  assert.equal(result.status, 0, result.output);
  assert.equal(result.ran[0], "guard");
  assert.ok(result.ran.includes("audit:lighthouse"));
  assert.match(result.output, /verify passed/);
});

test("verify --quick runs only the fast steps", () => {
  const result = verify("none", ["--quick"]);
  assert.equal(result.status, 0, result.output);
  assert.deepEqual(result.ran, [
    "guard",
    "format:check",
    "lint",
    "typecheck:convex",
    "typecheck:tools",
    "check:agnostic",
    "test:contracts",
  ]);
});

/** A git checkout with one commit, so the driver can tell what it verified. */
function checkout(): { dir: string; head: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "anycard-checkout-"));
  const git = (...args: string[]) =>
    spawnSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      env: withoutGitVariables(),
    }).stdout.trim();
  git("init", "-q");
  fs.writeFileSync(path.join(dir, "a.txt"), "a\n");
  git("add", ".");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "a");
  return { dir, head: git("rev-parse", "HEAD") };
}

const verifiedIn = (dir: string) => {
  const file = path.join(dir, ".git", "anycard-verified");
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim() : null;
};

test("a full pass on a clean checkout records the commit it verified", () => {
  const { dir, head } = checkout();
  try {
    assert.equal(verify("none", [], dir).status, 0);
    assert.equal(verifiedIn(dir), head);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a pass with uncommitted changes, a quick pass or a failure records nothing", () => {
  const { dir } = checkout();
  try {
    assert.equal(verify("none", ["--quick"], dir).status, 0);
    assert.equal(verifiedIn(dir), null);
    assert.notEqual(verify("semgrep", [], dir).status, 0);
    assert.equal(verifiedIn(dir), null);
    fs.writeFileSync(path.join(dir, "a.txt"), "changed\n");
    assert.equal(verify("none", [], dir).status, 0);
    assert.equal(verifiedIn(dir), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

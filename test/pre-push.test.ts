import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { withoutGitVariables } from "./git-env.js";

const hook = path.resolve(".husky/pre-push");

/**
 * A checkout with the pre-push hook and a bare `origin`, where `npm run
 * verify` is a stand-in that logs each run and records HEAD as verified.
 */
function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "anycard-prepush-"));
  const work = path.join(root, "work");
  const bin = path.join(root, "bin");
  const log = path.join(root, "verify.log");
  fs.mkdirSync(bin);
  fs.writeFileSync(
    path.join(bin, "npm"),
    `#!/bin/sh\necho run >> "${log}"\ngit rev-parse HEAD > "$(git rev-parse --git-path anycard-verified)"\n`,
    { mode: 0o755 }
  );
  const env = {
    ...withoutGitVariables(),
    HOME: root,
    PATH: `${bin}${path.delimiter}${process.env.PATH}`,
  };
  const git = (...args: string[]) =>
    spawnSync("git", args, { cwd: work, env, encoding: "utf8" });
  spawnSync("git", ["init", "-q", "--bare", path.join(root, "origin.git")], {
    env,
  });
  spawnSync("git", ["init", "-q", "-b", "main", work], { env });
  git("config", "user.name", "t");
  git("config", "user.email", "t@t");
  // Only the pre-push hook: the repository's other hooks would run real checks.
  const hooks = path.join(root, "hooks");
  fs.mkdirSync(hooks);
  fs.copyFileSync(hook, path.join(hooks, "pre-push"));
  fs.chmodSync(path.join(hooks, "pre-push"), 0o755);
  git("config", "core.hooksPath", hooks);
  git("remote", "add", "origin", path.join(root, "origin.git"));
  const commit = (text: string) => {
    fs.writeFileSync(path.join(work, "a.txt"), text);
    git("add", ".");
    git("commit", "-qm", text);
  };
  const push = () => {
    const result = git("push", "-q", "origin", "main");
    assert.equal(result.status, 0, result.stderr);
  };
  const runs = () =>
    fs.existsSync(log)
      ? fs.readFileSync(log, "utf8").trim().split("\n").length
      : 0;
  return { root, work, git, commit, push, runs };
}

test("pushing main runs verify once, then not again for the same commit", () => {
  const repo = setup();
  try {
    repo.commit("one\n");
    repo.push();
    assert.equal(repo.runs(), 1);
    repo.push();
    assert.equal(
      repo.runs(),
      1,
      "an already verified commit is not verified again"
    );
    repo.commit("two\n");
    repo.push();
    assert.equal(repo.runs(), 2);
  } finally {
    fs.rmSync(repo.root, { recursive: true, force: true });
  }
});

test("a push with uncommitted changes is refused before verify runs", () => {
  const repo = setup();
  try {
    repo.commit("one\n");
    fs.writeFileSync(path.join(repo.work, "a.txt"), "not committed\n");
    const pushed = repo.git("push", "-q", "origin", "main");
    assert.notEqual(pushed.status, 0);
    assert.match(pushed.stderr, /nothing uncommitted/);
    assert.equal(repo.runs(), 0);
  } finally {
    fs.rmSync(repo.root, { recursive: true, force: true });
  }
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const script = path.resolve("scripts/publish-public.mjs");
const AUTHOR = "Owner <1+owner@users.noreply.github.com>";
const AGENT_VARIABLES = [
  "CLAUDECODE",
  "CODEX_SANDBOX",
  "CODEX_SANDBOX_NETWORK_DISABLED",
];
/**
 * The environment of someone running the script in a shell. Git exports its
 * own variables (`GIT_DIR`, `GIT_INDEX_FILE`) to a hook, and a child that
 * inherited them would work on the repository running the hook, not on its
 * own temporary one.
 */
const owner = () =>
  Object.fromEntries(
    Object.entries(process.env).filter(
      ([k]) => !AGENT_VARIABLES.includes(k) && !k.startsWith("GIT_")
    )
  );

/** A private repository with one commit of `files`. */
function repo(files: Record<string, string>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "anycard-publish-"));
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      env: owner(),
    }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "owner@example.com");
  git("config", "user.name", "Owner");
  git("config", "anycard.publicAuthor", AUTHOR);
  git("config", "anycard.privateTerms", "Jane Q Owner, acme-corp");
  for (const [file, text] of Object.entries({
    "package.json": "{}",
    ...files,
  })) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  }
  git("add", "-A");
  git("commit", "-q", "-m", "private work");
  return { dir, git };
}

const publish = (dir: string, ...args: string[]) =>
  spawnSync(process.execPath, [script, ...args], {
    cwd: dir,
    encoding: "utf8",
    env: owner(),
  });

test("publishes the source without private settings, as the public author, one commit per publish", () => {
  const { dir, git } = repo({
    "src/a.ts": "export const a = 1;\n",
    ".claude/settings.json": "{}",
    ".husky/pre-push": "exit 0\n",
    ".husky/pre-commit": "npm run verify\n",
  });
  assert.equal(publish(dir).status, 0);
  assert.deepEqual(git("ls-tree", "-r", "--name-only", "public").split("\n"), [
    ".husky/pre-commit",
    "package.json",
    "src/a.ts",
  ]);
  assert.equal(
    git("log", "-1", "--format=%an <%ae>|%cn <%ce>", "public"),
    `${AUTHOR}|${AUTHOR}`
  );
  fs.writeFileSync(path.join(dir, "src/a.ts"), "export const a = 2;\n");
  git("commit", "-qam", "more private work");
  git("commit", "-q", "--allow-empty", "-m", "and more");
  assert.equal(publish(dir).status, 0);
  assert.equal(git("rev-list", "--count", "public"), "2");
  assert.match(publish(dir).stdout, /Nothing new/);
});

test("the first publish continues the public repository's history", () => {
  const { dir, git } = repo({ "src/a.ts": "export {};\n" });
  const earlier = git(
    "commit-tree",
    git("rev-parse", "HEAD^{tree}"),
    "-m",
    "public history"
  );
  git("update-ref", "refs/remotes/public/main", earlier);
  fs.writeFileSync(path.join(dir, "src/a.ts"), "export const b = 1;\n");
  git("commit", "-qam", "private work");
  assert.equal(publish(dir).status, 0);
  assert.equal(git("rev-parse", "public^"), earlier);
});

test("refuses secrets, environment files, private terms and addresses, and changes nothing", () => {
  for (const files of <Record<string, string>[]>[
    { "src/k.ts": `const key = "${"sb_secret"}_abcdefghijklmnop";\n` },
    { ".env.prod.local": "SUPABASE_URL=x\n" },
    { "docs/a.md": "Written by Jane Q Owner at ACME-Corp\n" },
    { "docs/r.md": `Mirror of ${["anycard", "private"].join("-")}\n` },
    // Built from parts, so this file never holds an address the real check would refuse.
    { "docs/b.md": `Mail me at jane.doe@${"acme-corp"}.com\n` },
  ]) {
    const { dir, git } = repo(files);
    const result = publish(dir);
    assert.equal(result.status, 1, Object.keys(files)[0]);
    assert.match(result.stderr, /Not published/);
    assert.equal(git("branch", "--list", "public"), "");
  }
});

test("allows placeholder addresses, env examples and card artists' credits", () => {
  const { dir } = repo({
    "test/a.ts": 'const user = "Ada@Example.COM";\n',
    "backend/.env.example": "PORT=\n",
    "frontend/public/cards/x/1B.svg": `<!-- by artist@${"cards"}.org -->\n`,
  });
  const result = publish(dir, "--dry-run");
  assert.equal(result.status, 0, result.stderr);
});

test("an agent may run the dry run but not publish", () => {
  const { dir, git } = repo({ "src/a.ts": "export {};\n" });
  const asAgent = (...args: string[]) =>
    spawnSync(process.execPath, [script, ...args], {
      cwd: dir,
      encoding: "utf8",
      env: { ...owner(), CLAUDECODE: "1" },
    });
  assert.equal(asAgent("--dry-run").status, 0);
  const result = asAgent();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /owner’s step/);
  assert.equal(git("branch", "--list", "public"), "");
});

test("a temporary repository never touches the repository whose hook runs the tests", () => {
  const outer = fs.mkdtempSync(path.join(os.tmpdir(), "anycard-outer-"));
  execFileSync("git", ["init", "-q", "-b", "main"], {
    cwd: outer,
    env: owner(),
  });
  const before = { ...process.env };
  process.env.GIT_DIR = path.join(outer, ".git");
  try {
    const { dir, git } = repo({});
    assert.equal(
      git("config", "anycard.privateTerms"),
      "Jane Q Owner, acme-corp"
    );
    assert.equal(fs.existsSync(path.join(dir, ".git")), true);
  } finally {
    if (before.GIT_DIR === undefined) delete process.env.GIT_DIR;
    else process.env.GIT_DIR = before.GIT_DIR;
  }
  const config = execFileSync("git", ["config", "--local", "--list"], {
    cwd: outer,
    encoding: "utf8",
    env: owner(),
  });
  assert.doesNotMatch(config, /anycard\.|owner@example\.com/);
  assert.equal(
    execFileSync("git", ["rev-list", "--all", "--count"], {
      cwd: outer,
      encoding: "utf8",
      env: owner(),
    }).trim(),
    "0"
  );
});

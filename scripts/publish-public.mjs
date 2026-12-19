#!/usr/bin/env node
/**
 * Adds the source of a private commit to the `public` branch as one commit, the way the public
 * repository receives it: without the private repository's agent settings and push rules, and
 * authored by the owner's public identity. Run by the owner from a clean working tree:
 *
 *   npm run publish:public -- --dry-run     list what would be published and check it, change nothing
 *   npm run publish:public                  commit it onto `public` (pushing stays a separate step)
 *   npm run publish:public -- --each-commit instead, one public commit per private commit since the last publish,
 *                                           with its message and dates; combines with --dry-run
 *
 * Agents may run the dry run; publishing is the owner's step, after reading it.
 * Text that must never be published, such as the owner's full name or employer, comes from
 * `git config anycard.privateTerms` (comma-separated), so it stays out of the source too.
 * The public identity comes from `git config anycard.publicAuthor` ("Name <id+username@users.noreply.github.com>").
 * The first publish continues the public repository's history (`public/main`) when it is fetched.
 * Commits are built with git's plumbing from the private commits' trees, so no files are written.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BRANCH = "public";
/** Paths that stay in the private repository: agent settings and the agents' push rules, which name the private remotes. */
const PRIVATE = [
  ".claude/",
  ".husky/pre-push",
  "fastlane/",
  "Gemfile",
  "Gemfile.lock",
];
/** Text that must never leave the private repository. */
const FORBIDDEN = [
  [/\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}/, "a JSON web token"],
  [/\b(ghp|gho|ghs|ghu)_[A-Za-z0-9]{20,}|github_pat_\w{20,}/, "a GitHub token"],
  [/AKIA[0-9A-Z]{16}/, "an AWS key"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "a private key"],
  // A region (`<name>.eu-west-1.convex.cloud`) looks like a name; only what starts the host counts.
  [
    /(?<![\w.-])[a-z]+-[a-z]+-\d+(\.[a-z0-9-]+)?\.convex\.(cloud|site)\b/,
    "a Convex deployment address",
  ],
  [/\b(prod|dev|preview):[a-z]+-[a-z]+-\d+\b/, "a Convex deployment name"],
];
/** Joined here so this file, which is published, doesn't hold the name itself. */
const PRIVATE_REPOSITORY = ["anycard", "private"].join("-");
/** E-mail addresses that may appear: GitHub's no-reply addresses, placeholders and test domains. */
const ALLOWED_EMAIL =
  /^git@|@(users\.noreply\.github\.com|example\.(com|org|net|test)|email\.com|anycard\.test)$/i;
/** Third-party card art keeps its artists' credits, as its licence requires. */
const CREDITED = ["frontend/public/cards/"];
/** An address with a real-looking domain; versions (`npm@11.19.0`) and test values (`a@b.c`) are not. */
const EMAIL = /[\w.+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}\b/gi;

const dryRun = process.argv.includes("--dry-run");
const eachCommit = process.argv.includes("--each-commit");
const agent =
  process.env.CLAUDECODE ||
  process.env.CODEX_SANDBOX ||
  process.env.CODEX_SANDBOX_NETWORK_DISABLED;
const git = (args, opts = {}) =>
  execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 28, ...opts });
const tryGit = (args) => {
  try {
    return git(args, { stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
};
const stop = (problems) => {
  console.error(
    `Not published:\n${problems.map((p) => `  - ${p}`).join("\n")}`
  );
  process.exit(1);
};

if (!dryRun && agent)
  stop([
    "publishing is the owner’s step: run it yourself after reading the dry run",
  ]);
if (!dryRun && git(["status", "--porcelain", "--untracked-files=no"]).trim())
  stop(["commit or stash your changes first"]);
const isPrivate = (path) => PRIVATE.some((p) => path.startsWith(p));
const publishedEntries = (commit) =>
  git(["ls-tree", "-r", "-z", "--full-tree", commit])
    .split("\0")
    .filter(Boolean)
    .map((line) => {
      const [meta, path] = line.split("\t");
      const [mode, type, hash] = meta.split(" ");
      return { mode, type, hash, path };
    })
    .filter((e) => !isPrivate(e.path));
const source = git(["rev-parse", "HEAD"]).trim();
const published = publishedEntries(source);
const left =
  git(["ls-tree", "-r", "--name-only", "--full-tree", source])
    .split("\n")
    .filter(Boolean).length - published.length;
const tip =
  tryGit(["rev-parse", "--verify", "--quiet", `refs/heads/${BRANCH}`]) ||
  tryGit(["rev-parse", "--verify", "--quiet", "refs/remotes/public/main"]);

/**
 * The private commits to publish: HEAD alone, squashed, or with --each-commit every commit since the source the
 * last publish names, each as its own public commit. Commits that change only private paths are left out.
 */
let commits = [source];
if (eachCommit) {
  const last =
    tip &&
    git(["log", "-1", "--format=%B", tip]).match(
      /^Source of ([0-9a-f]{7,40})\.$/m
    )?.[1];
  const base =
    last && tryGit(["rev-parse", "--verify", "--quiet", `${last}^{commit}`]);
  if (!base)
    stop([
      `--each-commit continues from an earlier publish: ${BRANCH} has none that names its source`,
    ]);
  if (git(["merge-base", base, source]).trim() !== base)
    stop([
      `the last published source ${base.slice(0, 12)} is not in the history of HEAD`,
    ]);
  if (git(["rev-list", "--min-parents=2", `${base}..${source}`]).trim())
    stop(["--each-commit publishes a straight history, without merges"]);
  commits = git(["rev-list", "--reverse", `${base}..${source}`])
    .split("\n")
    .filter(Boolean)
    .filter((c) =>
      git(["diff-tree", "--no-commit-id", "--name-only", "-r", c])
        .split("\n")
        .filter(Boolean)
        .some((p) => !isPrivate(p))
    );
}

const privateTerms = [
  PRIVATE_REPOSITORY,
  ...tryGit(["config", "anycard.privateTerms"])
    .split(",")
    .map((term) => term.trim().toLowerCase())
    .filter(Boolean),
];

const problems = [];
const emails = new Set();
const checkText = (where, text, withEmails = true) => {
  for (const [pattern, what] of FORBIDDEN)
    if (pattern.test(text)) problems.push(`${where}: ${what}`);
  const lower = text.toLowerCase();
  if (privateTerms.some((term) => lower.includes(term)))
    problems.push(`${where}: a private name, address or repository`);
  if (withEmails)
    for (const m of text.matchAll(EMAIL))
      if (!ALLOWED_EMAIL.test(m[0])) emails.add(`${where}: ${m[0]}`);
};
// Every published tree is checked, so a secret added and removed again since the last publish is refused too.
const checked = new Set();
for (const commit of commits) {
  const where = (path) =>
    eachCommit ? `${commit.slice(0, 12)} ${path}` : path;
  if (eachCommit)
    checkText(where("message"), git(["log", "-1", "--format=%B", commit]));
  for (const e of commit === source ? published : publishedEntries(commit)) {
    if (/(^|\/)\.env(\.|$)/.test(e.path) && !e.path.endsWith(".env.example"))
      problems.push(`${where(e.path)}: an environment file`);
    if (e.type !== "blob" || checked.has(e.hash)) continue;
    checked.add(e.hash);
    const buf = execFileSync("git", ["cat-file", "blob", e.hash], {
      maxBuffer: 1 << 28,
    });
    if (buf.includes(0)) continue;
    // Lockfiles name package authors, as published on npm; card art keeps its artists' credits.
    checkText(
      where(e.path),
      buf.toString("utf8"),
      !e.path.endsWith("package-lock.json") &&
        !CREDITED.some((p) => e.path.startsWith(p))
    );
  }
}
for (const e of emails) problems.push(`${e} (an e-mail address)`);

const author = tryGit(["config", "anycard.publicAuthor"]);
const who = author.match(/^(.+?) <([^>]+@users\.noreply\.github\.com)>$/);
if (!who)
  problems.push(
    'set git config anycard.publicAuthor "Name <id+username@users.noreply.github.com>" (your public name and GitHub no-reply address)'
  );

const top = (p) => (p.includes("/") ? `${p.split("/")[0]}/` : p);
const summary = [...new Set(published.map((e) => top(e.path)))].sort();
const subject = (c) => git(["log", "-1", "--format=%h %s", c]).trim();
console.log(
  `From ${source.slice(0, 12)}: ${published.length} files published, ${left} kept private (${PRIVATE.join(", ")}).\n` +
    `Published: ${summary.join(" ")}\n` +
    (eachCommit
      ? `Branch ${BRANCH}: adds ${commits.length} commits after ${tip.slice(0, 12)}:\n${commits.map((c) => `  ${subject(c)}`).join("\n")}`
      : `Branch ${BRANCH}: ${tip ? `adds a commit after ${tip.slice(0, 12)}` : "starts with this commit"}.`)
);
if (problems.length) stop(problems);
if (dryRun) {
  console.log("Dry run: the checks passed and nothing was changed.");
  process.exit(0);
}

// Trees go through a scratch index, so the working tree and the real index stay as they are.
const scratch = mkdtempSync(join(tmpdir(), "publish-"));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));
const index = join(scratch, "index");
const messageFile = join(scratch, "message");
const treeOf = (entries) => {
  const env = { ...process.env, GIT_INDEX_FILE: index };
  git(["read-tree", "--empty"], { env });
  git(["update-index", "--index-info"], {
    env,
    input:
      entries.map((e) => `${e.mode} ${e.hash}\t${e.path}`).join("\n") + "\n",
  });
  return git(["write-tree"], { env }).trim();
};
const [, name, email] = who;
const identity = {
  GIT_AUTHOR_NAME: name,
  GIT_AUTHOR_EMAIL: email,
  GIT_COMMITTER_NAME: name,
  GIT_COMMITTER_EMAIL: email,
};
let parent = tip;
for (const commit of commits) {
  const tree = treeOf(commit === source ? published : publishedEntries(commit));
  if (parent && git(["rev-parse", `${parent}^{tree}`]).trim() === tree)
    continue;
  const sourceOf = `Source of ${commit.slice(0, 12)}.\n`;
  let message = `AnyCard\n\n${sourceOf}`;
  let dates = {};
  if (eachCommit) {
    message = `${git(["log", "-1", "--format=%B", commit]).trim()}\n\n${sourceOf}`;
    const [authored, committed] = git([
      "log",
      "-1",
      "--format=%aI%n%cI",
      commit,
    ])
      .trim()
      .split("\n");
    dates = { GIT_AUTHOR_DATE: authored, GIT_COMMITTER_DATE: committed };
  }
  writeFileSync(messageFile, message);
  parent = git(
    ["commit-tree", tree, ...(parent ? ["-p", parent] : []), "-F", messageFile],
    { env: { ...process.env, ...identity, ...dates } }
  ).trim();
}
if (parent === tip) {
  console.log(`Nothing new: ${BRANCH} already holds this source.`);
  process.exit(0);
}
const current = tryGit([
  "rev-parse",
  "--verify",
  "--quiet",
  `refs/heads/${BRANCH}`,
]);
git([
  "update-ref",
  `refs/heads/${BRANCH}`,
  parent,
  ...(current ? [current] : []),
]);
console.log(
  `Committed ${git(["rev-list", "--count", ...(tip ? [`${tip}..${parent}`] : [parent])]).trim()} on ${BRANCH}, up to ${parent.slice(0, 12)}. Push it yourself: git push public ${BRANCH}:main`
);

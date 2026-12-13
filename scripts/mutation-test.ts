/**
 * Mutation check for one game's rule module: makes small operator changes to
 * backend/src/rules/impl/<rulesId>.ts, one at a time, and runs the game's
 * fast tests against each. A change no test notices (a survivor) marks rule
 * code that is weakly tested.
 *
 *   npm run test:mutation -- katko [--limit 25] [--seed mutation]
 *
 * The same seed picks the same sites. The fast tests are the game's
 * integration scenarios, its save fixture replay, the contract tests that
 * name the game and one seeded liveness run. The report is written to
 * test-artifacts/mutation/<rulesId>.json. The module is rewritten in place
 * and restored after each mutant, on Ctrl-C and on failure; if the process
 * is killed outright, `git checkout` the file.
 */
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import {
  createRandom,
  fisherYates,
  stringToSeed,
} from "../backend/src/util/random.js";

const repoRoot = path.resolve(import.meta.dirname, "..");
const tsx = path.join(repoRoot, "node_modules/.bin/tsx");

type Kind =
  | "comparison"
  | "logic"
  | "arithmetic"
  | "boolean"
  | "integer"
  | "negation"
  | "return";

type Site = {
  kind: Kind;
  start: number;
  end: number;
  replacement: string;
  line: number;
  original: string;
  mutated: string;
};

type Status = "killed" | "survived" | "timeout";

type Outcome = Site & { status: Status; killedBy?: string; ms: number };

function parseArgs(argv: string[]) {
  let rulesId: string | undefined;
  let limit = 25;
  let seed = "mutation";
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--limit") limit = Number(argv[++i]);
    else if (arg === "--seed") seed = String(argv[++i]);
    else if (!arg.startsWith("--") && !rulesId) rulesId = arg;
    else throw new Error(`unknown argument ${arg}`);
  }
  if (!rulesId || !Number.isInteger(limit) || limit < 1) {
    throw new Error(
      "usage: npm run test:mutation -- <rulesId> [--limit N] [--seed S]"
    );
  }
  return { rulesId, limit, seed };
}

const SWAPS: Partial<Record<ts.SyntaxKind, [string, Kind]>> = {
  [ts.SyntaxKind.EqualsEqualsEqualsToken]: ["!==", "comparison"],
  [ts.SyntaxKind.ExclamationEqualsEqualsToken]: ["===", "comparison"],
  [ts.SyntaxKind.LessThanToken]: ["<=", "comparison"],
  [ts.SyntaxKind.LessThanEqualsToken]: ["<", "comparison"],
  [ts.SyntaxKind.GreaterThanToken]: [">=", "comparison"],
  [ts.SyntaxKind.GreaterThanEqualsToken]: [">", "comparison"],
  [ts.SyntaxKind.AmpersandAmpersandToken]: ["||", "logic"],
  [ts.SyntaxKind.BarBarToken]: ["&&", "logic"],
};

/**
 * Grid positions of table display cells. Tests leave display text out on
 * purpose, so moving a cell only adds survivors nobody should test.
 */
const DISPLAY_POSITIONS = new Set(["row", "col"]);

function isDisplayPosition(node: ts.Node): boolean {
  const parent = node.parent;
  return (
    ts.isPropertyAssignment(parent) &&
    ts.isIdentifier(parent.name) &&
    DISPLAY_POSITIONS.has(parent.name.text)
  );
}

function inTypePosition(node: ts.Node): boolean {
  for (let at: ts.Node | undefined = node.parent; at; at = at.parent) {
    if (ts.isTypeNode(at)) return true;
    if (ts.isStatement(at)) return false;
  }
  return false;
}

/**
 * Every place one simple mutation applies. The type checker tells numeric
 * `+` from string concatenation and finds boolean returns; strings and
 * comments are never touched because only syntax nodes are visited.
 */
function findSites(file: string): Site[] {
  const program = ts.createProgram([file], {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    strict: true,
    skipLibCheck: true,
    noEmit: true,
    types: [],
  });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(file);
  if (!source) throw new Error(`cannot parse ${file}`);
  const text = source.text;
  const sites: Site[] = [];
  const isNumber = (node: ts.Node) =>
    (checker.getTypeAtLocation(node).flags & ts.TypeFlags.NumberLike) !== 0;
  const isBoolean = (node: ts.Node) =>
    (checker.getTypeAtLocation(node).flags & ts.TypeFlags.BooleanLike) !== 0;
  const add = (kind: Kind, start: number, end: number, replacement: string) => {
    const { line } = source.getLineAndCharacterOfPosition(start);
    const lineStart = source.getPositionOfLineAndCharacter(line, 0);
    const lineEnd = text.indexOf("\n", lineStart);
    const original = text.slice(lineStart, lineEnd < 0 ? undefined : lineEnd);
    const mutated =
      original.slice(0, start - lineStart) +
      replacement +
      original.slice(end - lineStart);
    sites.push({
      kind,
      start,
      end,
      replacement,
      line: line + 1,
      original: original.trim(),
      mutated: mutated.split("\n")[0].trim(),
    });
  };
  const visit = (node: ts.Node) => {
    if (ts.isTypeNode(node)) return;
    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken;
      const swap = SWAPS[op.kind];
      if (swap) add(swap[1], op.getStart(source), op.end, swap[0]);
      const arithmetic =
        op.kind === ts.SyntaxKind.PlusToken ||
        op.kind === ts.SyntaxKind.MinusToken;
      if (arithmetic && isNumber(node.left) && isNumber(node.right)) {
        add(
          "arithmetic",
          op.getStart(source),
          op.end,
          op.kind === ts.SyntaxKind.PlusToken ? "-" : "+"
        );
      }
    } else if (
      node.kind === ts.SyntaxKind.TrueKeyword ||
      node.kind === ts.SyntaxKind.FalseKeyword
    ) {
      if (!inTypePosition(node)) {
        add(
          "boolean",
          node.getStart(source),
          node.end,
          node.kind === ts.SyntaxKind.TrueKeyword ? "false" : "true"
        );
      }
    } else if (ts.isNumericLiteral(node)) {
      const value = Number(node.text);
      if (
        Number.isInteger(value) &&
        !inTypePosition(node) &&
        !isDisplayPosition(node)
      ) {
        add("integer", node.getStart(source), node.end, String(value + 1));
      }
    } else if (
      ts.isPrefixUnaryExpression(node) &&
      node.operator === ts.SyntaxKind.ExclamationToken
    ) {
      const start = node.getStart(source);
      add("negation", start, start + 1, "");
    } else if (ts.isReturnStatement(node) && node.expression) {
      const value = node.expression;
      const literal =
        value.kind === ts.SyntaxKind.TrueKeyword ||
        value.kind === ts.SyntaxKind.FalseKeyword;
      if (!literal && isBoolean(value)) {
        const start = value.getStart(source);
        add("return", start, value.end, `!(${text.slice(start, value.end)})`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return sites;
}

/**
 * `limit` sites picked by `seed`, taking each kind in turn so that the many
 * integer literals of a module don't crowd out its comparisons.
 */
function pickSites(sites: Site[], limit: number, seed: string): Site[] {
  const random = createRandom(stringToSeed(seed));
  const byKind = new Map<Kind, Site[]>();
  for (const site of sites) {
    byKind.set(site.kind, [...(byKind.get(site.kind) ?? []), site]);
  }
  const queues = fisherYates(
    [...byKind.keys()]
      .sort()
      .map((kind) => fisherYates(byKind.get(kind) ?? [], random)),
    random
  );
  const picked: Site[] = [];
  for (let round = 0; picked.length < limit; round += 1) {
    const left = queues.filter((queue) => round < queue.length);
    if (left.length === 0) break;
    for (const queue of left) {
      if (picked.length < limit) picked.push(queue[round]);
    }
  }
  return picked.sort((a, b) => a.start - b.start);
}

type Check = { name: string; args: string[]; env?: Record<string, string> };

/** Whether `text` names `rulesId` as a whole word ("golf", not "minigolf"). */
function names(text: string, rulesId: string): boolean {
  const partOfWord = (char: string | undefined) =>
    char !== undefined && /[\w-]/.test(char);
  for (let at = text.indexOf(rulesId); at >= 0;) {
    if (!partOfWord(text[at - 1]) && !partOfWord(text[at + rulesId.length]))
      return true;
    at = text.indexOf(rulesId, at + 1);
  }
  return false;
}

function contractTestsNaming(rulesId: string): string[] {
  return fs
    .readdirSync(path.join(repoRoot, "test"))
    .filter(
      (name) => name.endsWith(".test.ts") && name !== "save-fixtures.test.ts"
    )
    .filter((name) =>
      names(fs.readFileSync(path.join(repoRoot, "test", name), "utf8"), rulesId)
    )
    .map((name) => `test/${name}`);
}

function checksFor(rulesId: string): Check[] {
  const checks: Check[] = [
    {
      name: "scenarios",
      args: ["test/integration/runner/run.ts", rulesId],
    },
    {
      name: "save fixture",
      args: [
        "--test",
        `--test-name-pattern=^${rulesId}: `,
        "test/save-fixtures.test.ts",
      ],
    },
    {
      name: "liveness",
      args: ["test/integration/runner/liveness.ts"],
      env: {
        LIVENESS_RULES: rulesId,
        LIVENESS_VARIANT_START: "0",
        LIVENESS_VARIANTS: "1",
      },
    },
  ];
  const contracts = contractTestsNaming(rulesId);
  if (contracts.length > 0) {
    checks.push({ name: "contract tests", args: ["--test", ...contracts] });
  }
  return checks;
}

const running = new Set<ChildProcess>();

function stopAll() {
  for (const child of running) {
    // Each check runs in its own process group: tsx starts a second node.
    if (child.pid) {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        // Already gone.
      }
    }
  }
  running.clear();
}

/**
 * Runs the checks side by side and stops at the first failure, which names
 * the check that killed the mutant.
 */
function runChecks(
  checks: Check[],
  timeoutMs: number
): Promise<{ status: Status; killedBy?: string; output?: string }> {
  return new Promise((resolve) => {
    let pending = checks.length;
    let settled = false;
    const finish = (result: {
      status: Status;
      killedBy?: string;
      output?: string;
    }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      stopAll();
      resolve(result);
    };
    const timer = setTimeout(() => finish({ status: "timeout" }), timeoutMs);
    for (const check of checks) {
      const child = spawn(tsx, check.args, {
        cwd: repoRoot,
        env: { ...process.env, ...check.env },
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
      running.add(child);
      let output = "";
      const keep = (chunk: Buffer) => {
        output = (output + chunk.toString()).slice(-4000);
      };
      child.stdout?.on("data", keep);
      child.stderr?.on("data", keep);
      child.on("exit", (code) => {
        running.delete(child);
        if (code !== 0) {
          finish({ status: "killed", killedBy: check.name, output });
          return;
        }
        pending -= 1;
        if (pending === 0) finish({ status: "survived" });
      });
    }
  });
}

async function main() {
  const { rulesId, limit, seed } = parseArgs(process.argv.slice(2));
  const relative = `backend/src/rules/impl/${rulesId}.ts`;
  const file = path.join(repoRoot, relative);
  if (!fs.existsSync(file)) throw new Error(`no rule module ${relative}`);
  const original = fs.readFileSync(file, "utf8");
  const restore = () => fs.writeFileSync(file, original);
  const interrupted = (signal: NodeJS.Signals) => {
    stopAll();
    restore();
    console.error(`\n${signal}: ${relative} restored`);
    process.exit(130);
  };
  process.on("SIGINT", interrupted);
  process.on("SIGTERM", interrupted);

  const started = Date.now();
  const sites = findSites(file);
  const picked = pickSites(sites, limit, seed);
  console.log(
    `${relative}: ${sites.length} sites, testing ${picked.length} (seed ${seed})`
  );

  // A check the unmutated module already fails can't judge a mutant; it is
  // left out, loudly, so the other checks still measure the tests.
  const checks: Check[] = [];
  const failing: string[] = [];
  let baselineMs = 0;
  for (const check of checksFor(rulesId)) {
    const checkStarted = Date.now();
    const result = await runChecks([check], 15 * 60_000);
    baselineMs = Math.max(baselineMs, Date.now() - checkStarted);
    if (result.status === "survived") {
      checks.push(check);
    } else {
      failing.push(check.name);
      console.warn(
        `WARNING: the unmutated module fails ${check.name}; it is left out.\n${result.output?.slice(-1500) ?? "(timeout)"}`
      );
    }
  }
  if (checks.length === 0) throw new Error("every check fails unmutated");
  console.log(`checks: ${checks.map((check) => check.name).join(", ")}`);
  const timeoutMs = Math.max(baselineMs * 3, baselineMs + 30_000);
  console.log(
    `baseline ${(baselineMs / 1000).toFixed(1)}s, timeout per mutant ${(timeoutMs / 1000).toFixed(0)}s`
  );

  const outcomes: Outcome[] = [];
  for (const [index, site] of picked.entries()) {
    const mutantStarted = Date.now();
    let result;
    try {
      fs.writeFileSync(
        file,
        original.slice(0, site.start) +
          site.replacement +
          original.slice(site.end)
      );
      result = await runChecks(checks, timeoutMs);
    } finally {
      restore();
    }
    const ms = Date.now() - mutantStarted;
    outcomes.push({
      ...site,
      status: result.status,
      killedBy: result.killedBy,
      ms,
    });
    console.log(
      `[${index + 1}/${picked.length}] ${result.status.padEnd(8)} ${relative}:${site.line}  ${site.original} → ${site.mutated}${result.killedBy ? `  (${result.killedBy})` : ""} ${(ms / 1000).toFixed(1)}s`
    );
  }

  const count = (status: Status) =>
    outcomes.filter((outcome) => outcome.status === status).length;
  const killed = count("killed");
  const timeouts = count("timeout");
  const survivors = outcomes.filter((outcome) => outcome.status === "survived");
  const totalMs = Date.now() - started;
  const reportDir = path.join(repoRoot, "test-artifacts/mutation");
  fs.mkdirSync(reportDir, { recursive: true });
  const reportFile = path.join(reportDir, `${rulesId}.json`);
  fs.writeFileSync(
    reportFile,
    `${JSON.stringify(
      {
        rulesId,
        file: relative,
        seed,
        limit,
        sites: sites.length,
        checks: checks.map((check) => check.name),
        failingUnmutated: failing,
        baselineMs,
        timeoutMs,
        totalMs,
        score: {
          killed,
          timeout: timeouts,
          survived: survivors.length,
          total: outcomes.length,
        },
        mutants: outcomes.map(({ start, end, replacement, ...outcome }) => ({
          ...outcome,
          offset: start,
          length: end - start,
          replacement,
        })),
      },
      null,
      2
    )}\n`
  );

  console.log(
    `\nscore ${killed + timeouts}/${outcomes.length} killed${timeouts > 0 ? ` (${timeouts} by timeout)` : ""}, ${survivors.length} survived, ${(totalMs / 1000).toFixed(0)}s`
  );
  if (survivors.length > 0) {
    console.log("survivors (no test noticed these changes):");
    for (const site of survivors) {
      console.log(
        `  ${relative}:${site.line}  ${site.original} → ${site.mutated}`
      );
    }
  }
  console.log(`report: ${path.relative(repoRoot, reportFile)}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});

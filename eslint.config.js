import { pluginBoundaries } from "./scripts/eslint-boundaries.js";
import path from "node:path";
import { fileURLToPath } from "node:url";
import js from "@eslint/js";
import globals from "globals";
import nodePlugin from "eslint-plugin-n";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";
import prettierConfig from "eslint-config-prettier";

const baseExtends = [js.configs.recommended, ...tseslint.configs.recommended];
const baseRules = {
  semi: ["error", "always"],
  "@typescript-eslint/no-unused-expressions": "off",
  "no-unused-expressions": "off",
};
const tsconfigRootDir = path.dirname(fileURLToPath(import.meta.url));

// The engine core runs on the server and, offline, in the browser, so it uses no platform
// facilities.
const engineCoreFiles = [
  "backend/src/intent-step.ts",
  "backend/src/event-log.ts",
  "backend/src/rule-engine.ts",
  "backend/src/validation-state.ts",
  "backend/src/visibility.ts",
  "backend/src/event-attribution.ts",
  "backend/src/shuffler.ts",
  "backend/src/state.ts",
  "backend/src/event-application.ts",
  "backend/src/view-ids.ts",
  "backend/src/view-projection.ts",
  "backend/src/move-labels.ts",
  "backend/src/pile-role.ts",
  "backend/src/game-data.ts",
  "backend/src/game-definitions.ts",
  "backend/src/ai/simulation-bot.ts",
  "backend/src/util/random.ts",
  "backend/src/util/card-notation.ts",
  "backend/src/util/actions.ts",
  "backend/src/rules/**/*.ts",
  "shared/*.ts",
];

export default tseslint.config(
  {
    ignores: [
      "frontend/dist",
      "frontend/android/**",
      "backend/dist",
      "test-artifacts/**",
      "tools/anti-slop/**",
      "convex/_generated/**",
    ],
  },
  {
    name: "frontend-react",
    files: ["frontend/**/*.{ts,tsx}"],
    extends: baseExtends,
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        tsconfigRootDir,
      },
      ecmaVersion: 2020,
      sourceType: "module",
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": [
        "warn",
        { allowConstantExport: true },
      ],
      ...baseRules,
    },
  },
  {
    name: "backend-node",
    files: ["backend/**/*.ts"],
    extends: baseExtends,
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        tsconfigRootDir,
      },
      ecmaVersion: 2020,
      sourceType: "module",
      globals: globals.node,
    },
    plugins: {
      n: nodePlugin,
    },
    rules: {
      ...baseRules,
      "n/no-missing-import": "off",
      "n/no-unsupported-features/es-syntax": "off",
    },
  },
  {
    name: "shared",
    files: ["shared/**/*.ts"],
    extends: baseExtends,
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        tsconfigRootDir,
      },
      ecmaVersion: 2020,
      sourceType: "module",
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
    rules: baseRules,
  },
  {
    // Convex's default runtime offers web APIs only, not Node's.
    name: "convex",
    files: ["convex/**/*.ts"],
    extends: baseExtends,
    languageOptions: { globals: globals.worker },
    rules: baseRules,
  },
  {
    name: "test-tooling",
    files: ["test/**/*.ts", "scripts/*.ts", "playwright.config.ts"],
    extends: baseExtends,
    languageOptions: { globals: globals.node },
    rules: baseRules,
  },
  {
    name: "typed-safety",
    files: [
      "backend/src/**/*.ts",
      "frontend/src/**/*.{ts,tsx}",
      "shared/**/*.ts",
      "test/**/*.ts",
      "scripts/*.ts",
      "convex/**/*.ts",
    ],
    languageOptions: {
      parserOptions: {
        project: [
          "./backend/tsconfig.json",
          "./frontend/tsconfig.json",
          "./tsconfig.tools.json",
          "./convex/tsconfig.json",
        ],
        tsconfigRootDir,
      },
    },
    rules: {
      "@typescript-eslint/await-thenable": "error",
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": [
        "error",
        { checksVoidReturn: { attributes: false } },
      ],
    },
  },
  {
    name: "deterministic-rules",
    files: ["backend/src/rules/impl/*.ts", "backend/src/rules/util/*.ts"],
    rules: {
      "no-restricted-properties": [
        "error",
        {
          object: "Math",
          property: "random",
          message: "Use the game seed and deterministic random utilities.",
        },
        {
          object: "Date",
          property: "now",
          message: "Rules must derive time from the input event log.",
        },
        {
          object: "performance",
          property: "now",
          message: "Rules must be independent of wall-clock time.",
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: "NewExpression[callee.name='Date'][arguments.length=0]",
          message: "Pass an input timestamp; rules must be repeatable.",
        },
        {
          selector: "CallExpression[callee.name='Date']",
          message: "Rules must be independent of wall-clock time.",
        },
      ],
    },
  },
  {
    files: ["test/**/*.test.ts"],
    rules: {
      "@typescript-eslint/no-floating-promises": [
        "error",
        {
          allowForKnownSafeCalls: [
            {
              from: "package",
              package: "node:test",
              name: ["it", "test", "describe"],
            },
          ],
        },
      ],
    },
  },
  {
    name: "platform-free-engine",
    files: engineCoreFiles,
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: "^node:",
              message: "The engine core runs outside Node too.",
            },
            {
              regex:
                "^(fs|path|crypto|url|os|child_process|http|https|net|socket\\.io.*|express|@supabase/.*|react|react-dom)$",
              message:
                "The engine core uses no platform, network, storage or UI module.",
            },
            {
              regex: "/(session|persistence|identity|llm)/|/socket(\\.js)?$",
              message:
                "The engine core does not depend on server sessions, persistence, identity or transport.",
            },
          ],
        },
      ],
      "no-restricted-globals": [
        "error",
        ...[
          "process",
          "Buffer",
          "window",
          "document",
          "localStorage",
          "sessionStorage",
          "fetch",
        ].map((name) => ({
          name,
          message: "The engine core uses no platform globals; pass values in.",
        })),
      ],
      "no-console": "error",
    },
  },
  {
    name: "architecture",
    files: [
      "backend/src/**/*.ts",
      "frontend/src/**/*.{ts,tsx}",
      "shared/**/*.ts",
    ],
    plugins: { local: { rules: { "plugin-boundaries": pluginBoundaries } } },
    rules: { "local/plugin-boundaries": "error" },
  },
  {
    name: "javascript-tooling",
    files: ["scripts/*.{js,mjs,cjs}", "*.{js,cjs}"],
    languageOptions: { globals: globals.node },
    rules: { ...js.configs.recommended.rules },
  },
  prettierConfig
);

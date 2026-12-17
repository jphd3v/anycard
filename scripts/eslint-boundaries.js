import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const relative = (file) => path.relative(root, file).split(path.sep).join("/");

/** @type {import("eslint").Rule.RuleModule} */
export const pluginBoundaries = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      boundary:
        "{{source}} may not import {{target}}. Keep plugins isolated, the frontend/shared code independent of the backend (only frontend/src/worker/ hosts it) and the engine independent of convex/.",
    },
  },
  create(context) {
    const source = relative(context.filename);
    function check(node) {
      if (
        !node ||
        typeof node.value !== "string" ||
        !node.value.startsWith(".")
      )
        return;
      const target = relative(
        path.resolve(path.dirname(context.filename), node.value)
      );
      const importsPlugin = target.startsWith("backend/src/rules/impl/");
      const isRegistry = source === "backend/src/rules/registry.ts";
      const isFrontend = source.startsWith("frontend/");
      // The engine worker hosts the backend's session modules on the device.
      const isEngineWorker = source.startsWith("frontend/src/worker/");
      const isShared = source.startsWith("shared/");
      const pluginImportsRegistry =
        source.startsWith("backend/src/rules/impl/") &&
        /^backend\/src\/rules\/registry\.[cm]?[jt]s$/.test(target);
      const crossesBoundary =
        (importsPlugin && !isRegistry) ||
        pluginImportsRegistry ||
        (isFrontend && !isEngineWorker && target.startsWith("backend/")) ||
        (isShared &&
          (target.startsWith("backend/") || target.startsWith("frontend/"))) ||
        ((isShared || source.startsWith("backend/")) &&
          target.startsWith("convex/"));
      if (crossesBoundary)
        context.report({
          node,
          messageId: "boundary",
          data: { source, target },
        });
    }
    return {
      ImportDeclaration: (node) => check(node.source),
      ExportNamedDeclaration: (node) => check(node.source),
      ExportAllDeclaration: (node) => check(node.source),
      ImportExpression: (node) => check(node.source),
      CallExpression: (node) => {
        if (node.callee.type === "Identifier" && node.callee.name === "require")
          check(node.arguments[0]);
      },
    };
  },
};

/**
 * The environment without git's own variables. Inside a hook git exports
 * `GIT_INDEX_FILE`, and in a worktree `GIT_DIR`; a test that runs git in a
 * scratch checkout with them would change this repository instead.
 */
export function withoutGitVariables(
  env: NodeJS.ProcessEnv = process.env
): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(env).filter(([key]) => !key.startsWith("GIT_"))
  );
}

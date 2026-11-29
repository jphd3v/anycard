import type { GameDataSource } from "../../../backend/src/game-data.js";

/**
 * The game data source over bundled files: `files` maps
 * `<root>/<rulesId>/<fileName>` to the file's text, as `import.meta.glob`
 * returns them.
 */
export function bundledGameData(
  files: Record<string, string>,
  root: string
): GameDataSource {
  return {
    readFile: (rulesId, fileName) => files[`${root}/${rulesId}/${fileName}`],
  };
}

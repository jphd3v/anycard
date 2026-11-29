/**
 * Where game definitions come from: the files under `rules/<rulesId>/`. The
 * server reads them from disk (`game-data-fs.ts`); the offline worker bundles
 * them. The loaders read through this source, so they stay platform-free.
 */
export type GameDataSource = {
  /** The file's text, or undefined when the game has no such file. */
  readFile(rulesId: string, fileName: string): string | undefined;
};

let source: GameDataSource | null = null;

export function configureGameData(next: GameDataSource): void {
  source = next;
}

export function readRulesFile(
  rulesId: string,
  fileName: string
): string | undefined {
  if (!source) {
    throw new Error(
      "No game data source is configured; the server imports game-data-fs.js"
    );
  }
  return source.readFile(rulesId, fileName);
}

import fs from "node:fs";
import path from "node:path";
import { configureGameData, type GameDataSource } from "./game-data.js";
import { resolveRulesDir } from "./util/rules-path.js";

const RULES_DIR = path.resolve(resolveRulesDir());

/** Reads game definitions from the `rules/` directory on disk. */
export const fsGameData: GameDataSource = {
  readFile(rulesId, fileName) {
    const filePath = path.resolve(RULES_DIR, rulesId, fileName);
    if (!filePath.startsWith(RULES_DIR + path.sep)) {
      throw new Error(
        `Refusing to read outside the rules directory: ${filePath}`
      );
    }
    try {
      return fs.readFileSync(filePath, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw err;
    }
  },
};

// Importing this module is how the server, tests and tools choose the disk.
configureGameData(fsGameData);

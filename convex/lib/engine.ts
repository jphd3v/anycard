import { configureGameData } from "../../backend/src/game-data.js";
import { RULES_FILES } from "../../rules/convexRulesFiles.generated.js";

// Every function module imports this first, so the engine reads the bundled
// rules files instead of the disk.
configureGameData({
  readFile: (rulesId, fileName) => RULES_FILES[`${rulesId}/${fileName}`],
});

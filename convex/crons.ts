import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

crons.daily(
  "clear tables nobody started",
  { hourUTC: 3, minuteUTC: 0 },
  internal.maintenance.clearStaleTables,
  {}
);

crons.daily(
  "clear old test sign-in codes",
  { hourUTC: 3, minuteUTC: 5 },
  internal.testInbox.clearOld,
  {}
);

export default crons;

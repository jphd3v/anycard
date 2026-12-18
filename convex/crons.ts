import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

crons.daily(
  "clear tables nobody started",
  { hourUTC: 3, minuteUTC: 0 },
  internal.maintenance.clearStaleTables,
  {}
);

export default crons;

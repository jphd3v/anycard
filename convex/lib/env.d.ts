/** Convex's default runtime has `process.env`, but no other Node API. */
declare const process: { env: Record<string, string | undefined> };

// backend/src/config.ts
// Centralized environment configuration with defaults
import dotenv from "dotenv";
import os from "node:os";
import path from "node:path";

// Local settings live outside the repository, so no secret sits in a checkout.
// Variables already set win; a hosted server has no such file and uses its own.
dotenv.config({
  path: path.join(os.homedir(), ".config", "anycard", "backend.env"),
});

export interface EnvironmentConfig {
  port: number;
  supabaseAutosaveEnabled: boolean;
  supabaseIdentityEnabled: boolean;
  supabaseUrl?: string;
  supabaseSecretKey?: string;
  finishedGameTtlMs: number;
  maxActiveGames: number;
  /** Joining the family needs this; online play needs the family when accounts are on. */
  familyCode: string | null;
}

function parseBooleanEnv(value: string | undefined): boolean {
  return value === "true" || value === "1";
}

export function getEnvironmentConfig(): EnvironmentConfig {
  const supabaseSecretKey = process.env.SUPABASE_SECRET_KEY;

  return {
    port: Number(process.env.PORT ?? 3000),
    supabaseAutosaveEnabled: parseBooleanEnv(
      process.env.SUPABASE_AUTOSAVE_ENABLED
    ),
    supabaseIdentityEnabled: parseBooleanEnv(
      process.env.SUPABASE_IDENTITY_ENABLED
    ),
    supabaseUrl: process.env.SUPABASE_URL,
    supabaseSecretKey,
    finishedGameTtlMs: Number(
      process.env.FINISHED_GAME_TTL_MS ?? 15 * 60 * 1000
    ),
    maxActiveGames: Number(process.env.MAX_ACTIVE_GAMES ?? 100),
    familyCode: process.env.FAMILY_CODE?.trim() || null,
  };
}

/**
 * What keeps the server from starting with `config`: a switch that is on
 * without the settings it needs. Each would otherwise run with that feature,
 * or the family gate, quietly broken.
 */
export function configurationProblems(config: EnvironmentConfig): string[] {
  const problems: string[] = [];
  const supabase = (feature: string) => {
    if (!config.supabaseUrl) problems.push(`${feature} needs SUPABASE_URL.`);
    if (!config.supabaseSecretKey) {
      problems.push(`${feature} needs SUPABASE_SECRET_KEY.`);
    }
  };
  if (config.supabaseIdentityEnabled) {
    supabase("SUPABASE_IDENTITY_ENABLED");
    if (!config.familyCode) {
      problems.push(
        "SUPABASE_IDENTITY_ENABLED needs FAMILY_CODE: with sign-in on, online play is for family members only, and joining needs the family code."
      );
    }
  }
  if (config.supabaseAutosaveEnabled) supabase("SUPABASE_AUTOSAVE_ENABLED");
  return problems;
}

export function getEnvironmentVariablesInfo(): Array<{
  key: string;
  value: string;
  defaultValue: string;
  isSet: boolean;
}> {
  const config = getEnvironmentConfig();

  return [
    {
      key: "PORT",
      value: String(process.env.PORT ?? config.port),
      defaultValue: "3000",
      isSet: Boolean(process.env.PORT),
    },
    {
      key: "SUPABASE_AUTOSAVE_ENABLED",
      value: process.env.SUPABASE_AUTOSAVE_ENABLED || "false",
      defaultValue: "false",
      isSet: Boolean(process.env.SUPABASE_AUTOSAVE_ENABLED),
    },
    {
      key: "SUPABASE_IDENTITY_ENABLED",
      value: process.env.SUPABASE_IDENTITY_ENABLED || "false",
      defaultValue: "false",
      isSet: Boolean(process.env.SUPABASE_IDENTITY_ENABLED),
    },
    {
      key: "SUPABASE_URL",
      value: process.env.SUPABASE_URL ? "[SET]" : "[NOT SET]",
      defaultValue: "[OPTIONAL]",
      isSet: Boolean(process.env.SUPABASE_URL),
    },
    {
      key: "SUPABASE_SECRET_KEY",
      value: config.supabaseSecretKey ? "[SET]" : "[NOT SET]",
      defaultValue: "[OPTIONAL]",
      isSet: Boolean(config.supabaseSecretKey),
    },
    {
      key: "FAMILY_CODE",
      value: process.env.FAMILY_CODE ? "[SET]" : "[NOT SET]",
      defaultValue: "[REQUIRED WITH SIGN-IN]",
      isSet: Boolean(process.env.FAMILY_CODE),
    },
  ];
}

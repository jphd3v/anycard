import { z } from "zod";
import { GameEventPayloadSchema, TextSchema } from "./schemas.js";

export const ValidationResultSchema = z.object({
  valid: z.boolean(),
  reason: TextSchema.nullable().optional(),
  engineEvents: z.array(GameEventPayloadSchema).default([]),
});

export type EngineEvent = z.infer<typeof GameEventPayloadSchema>;
export type ValidationResult = z.infer<typeof ValidationResultSchema>;

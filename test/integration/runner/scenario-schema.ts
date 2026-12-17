import { z } from "zod";
import { ClientIntentSchema } from "../../../shared/schemas.js";

const count = z.number().int().nonnegative();
const positive = z.number().int().positive();
const eventExpect = z
  .object({
    includeTypes: z.array(z.string()).optional(),
    excludeTypes: z.array(z.string()).optional(),
    exactTypes: z.array(z.string()).optional(),
    minCounts: z.record(z.string(), count).optional(),
    maxCounts: z.record(z.string(), count).optional(),
  })
  .strict();
const intentExtras = {
  comment: z.string().optional(),
  gameId: z.string().default("scenario"),
  expectedError: z.string().min(1).optional(),
  expectEvents: eventExpect.optional(),
  probeLegalIntents: count.optional(),
};
const [move, action] = ClientIntentSchema.options;
const intent = z.discriminatedUnion("type", [
  move.extend(intentExtras).strict(),
  action.extend(intentExtras).strict(),
]);

export const ScenarioSchema = z
  .object({
    id: z.string().min(1),
    comment: z.string().optional(),
    description: z.string().optional(),
    tags: z.array(z.string()).optional(),
    rulesId: z.string().min(1),
    seed: z.string().min(1),
    gameId: z.string().optional(),
    players: z
      .array(
        z
          .object({
            id: z.string(),
            name: z.string().optional(),
            bot: z.boolean().optional(),
          })
          .strict()
      )
      .min(1)
      .optional(),
    initialRulesState: z.record(z.string(), z.unknown()).optional(),
    mode: z.enum(["scripted", "auto"]).default("scripted"),
    intents: z.array(intent).optional(),
    auto: z
      .object({
        policy: z.enum(["first-legal", "seeded"]).optional(),
        maxMoves: positive,
        logEvery: count.optional(),
        stopWhen: z
          .object({
            dealNumberAtLeast: positive.optional(),
            awaitingNextDeal: z.literal(true).optional(),
          })
          .strict()
          .refine(
            (stop) =>
              stop.dealNumberAtLeast !== undefined ||
              stop.awaitingNextDeal !== undefined,
            "stopWhen needs a condition"
          )
          .optional(),
      })
      .strict()
      .optional(),
    expect: z
      .object({
        dealNumber: count.optional(),
        winner: z.string().nullable().optional(),
        currentPlayer: z.string().nullable().optional(),
        actions: z.unknown().optional(),
        scoreboards: z.unknown().optional(),
        rulesState: z.unknown().optional(),
        cardVisuals: z
          .record(
            z.string(),
            z.object({ rotationDeg: z.number().optional() }).strict()
          )
          .optional(),
        pileProperties: z
          .record(
            z.string(),
            z
              .object({
                layout: z.string().optional(),
                label: z.string().optional(),
                caption: z.string().optional(),
                isHand: z.boolean().optional(),
              })
              .strict()
          )
          .optional(),
        piles: z
          .record(
            z.string(),
            z
              .object({
                cardIds: z.array(count).optional(),
                size: count.optional(),
                minSize: count.optional(),
                visibility: z.string().optional(),
              })
              .strict()
          )
          .optional(),
      })
      .strict()
      .optional(),
    expectLog: z
      .object({
        minEntries: count.optional(),
        contains: z.array(z.string()).optional(),
        excludes: z.array(z.string()).optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .superRefine((scenario, context) => {
    if (
      scenario.mode === "scripted" &&
      scenario.intents?.length === 0 &&
      (!scenario.expect || Object.keys(scenario.expect).length === 0)
    ) {
      context.addIssue({
        code: "custom",
        message: "An initial-state scenario needs explicit expectations.",
      });
    }
    if (
      scenario.mode === "auto"
        ? !scenario.auto || scenario.intents !== undefined
        : !scenario.intents || scenario.auto !== undefined
    ) {
      context.addIssue({
        code: "custom",
        message:
          "Use intents for scripted scenarios, or auto settings for auto scenarios, exclusively.",
      });
    }
  });

export type Scenario = z.infer<typeof ScenarioSchema>;

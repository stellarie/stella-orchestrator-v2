import { z } from "zod";
import { GateKindSchema, PipelineStageSchema, ModeSchema, RoleSchema } from "./enums.js";

export const GateResultSchema = z.object({
  kind: GateKindSchema,
  passed: z.boolean(),
  output: z.string(),
});
export type GateResult = z.infer<typeof GateResultSchema>;

export const BlackboardEntrySchema = z.object({
  path: z.string().min(1),
  content: z.string(),
  byRole: z.union([RoleSchema, z.literal("driver")]),
});
export type BlackboardEntry = z.infer<typeof BlackboardEntrySchema>;

export const RunStateSchema = z.object({
  runId: z.string().min(1),
  stage: PipelineStageSchema,
  mode: ModeSchema,
  iterations: z.record(z.string(), z.number().int().nonnegative()).default({}),
  escalated: z.boolean().default(false),
});
export type RunState = z.infer<typeof RunStateSchema>;

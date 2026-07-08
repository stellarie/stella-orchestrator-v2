import { z } from "zod";
import { RoleSchema } from "./enums.js";

export const ModelConfigSchema = z.object({
  name: z.string().min(1),
  thinking: z.boolean(),
  reasoningEffort: z.enum(["low", "medium", "high", "max"]),
  maxOutputTokens: z.number().int().positive(),
});
export type ModelConfig = z.infer<typeof ModelConfigSchema>;

export const WorkerDefSchema = z.object({
  role: RoleSchema,
  initialPrompt: z.string().min(1),
  skills: z.array(z.string()).default([]),
  tools: z.array(z.string()).default([]),
  model: ModelConfigSchema,
});
export type WorkerDef = z.infer<typeof WorkerDefSchema>;

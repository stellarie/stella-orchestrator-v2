import { z } from "zod";

export const ToolCallSchema = z.object({
  tool: z.string().min(1),
  op: z.string().min(1),
  args: z.record(z.string(), z.unknown()).default({}),
});
export type ToolCall = z.infer<typeof ToolCallSchema>;

export const ToolResultSchema = z.object({
  ok: z.boolean(),
  output: z.string(),
  error: z.string().optional(),
});
export type ToolResult = z.infer<typeof ToolResultSchema>;

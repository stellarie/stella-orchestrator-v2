import type { ToolResult } from "@stella/shared";

/** Runtime context handed to every tool. Extended with `blackboard` in the blackboard task. */
export interface ToolContext {
  root: string;
}

export interface Tool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  execute(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult>;
}

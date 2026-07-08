import type { ToolResult } from "@stella/shared";
import type { Blackboard } from "../blackboard/store.js";

/** Runtime context handed to every tool. */
export interface ToolContext {
  root: string;
  blackboard?: Blackboard;
}

export interface Tool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  execute(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult>;
}

import type { ToolResult } from "@stella/shared";
import type { Tool, ToolContext } from "./types.js";

async function execute(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const bb = ctx.blackboard;
  if (!bb) return { ok: false, output: "", error: "no blackboard in context" };
  const op = String(args.op ?? "");
  try {
    switch (op) {
      case "write":
        await bb.write(String(args.path), String(args.content ?? ""));
        return { ok: true, output: `wrote ${String(args.path)}` };
      case "read":
        return { ok: true, output: await bb.read(String(args.path)) };
      case "list":
        return { ok: true, output: (await bb.list()).join("\n") };
      default:
        return { ok: false, output: "", error: `unknown blackboard op: ${op}` };
    }
  } catch (e) {
    return { ok: false, output: "", error: e instanceof Error ? e.message : String(e) };
  }
}

export const blackboardTool: Tool = {
  name: "blackboard",
  description: "Read, write, and list shared blackboard artifacts under .blackboard/ in the repo.",
  parameters: {
    type: "object",
    properties: {
      op: { type: "string", enum: ["read", "write", "list"] },
      path: { type: "string" },
      content: { type: "string" },
    },
    required: ["op"],
  },
  execute,
};

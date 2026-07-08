import type { ToolResult, MemoryScope } from "@stella/shared";
import type { Tool, ToolContext } from "./types.js";

function scopeOf(args: Record<string, unknown>): MemoryScope {
  return args.scope === "global" ? "global" : "project";
}

async function execute(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const mem = ctx.memory;
  if (!mem) return { ok: false, output: "", error: "no memory in context" };
  const op = String(args.op ?? "");
  try {
    switch (op) {
      case "list":
        if (args.scope === "global" || args.scope === "project") {
          return { ok: true, output: await mem.store(scopeOf(args)).compileIndex() };
        }
        return { ok: true, output: await mem.compileIndex() };
      case "read":
        return { ok: true, output: await mem.store(scopeOf(args)).readEntry(String(args.name)) };
      case "propose": {
        const id = await mem.store(scopeOf(args)).proposeCandidate({
          title: String(args.title ?? ""),
          body: String(args.body ?? ""),
          proposedBy: ctx.role ?? "unknown",
          run: ctx.runId ?? "unknown",
        });
        return { ok: true, output: `proposed candidate ${id} (${scopeOf(args)})` };
      }
      default:
        return { ok: false, output: "", error: `unknown memory op: ${op}` };
    }
  } catch (e) {
    return { ok: false, output: "", error: e instanceof Error ? e.message : String(e) };
  }
}

export const memoryTool: Tool = {
  name: "memory",
  description:
    "Read/list durable memory and propose new memory candidates. scope: global|project (default project). Ops: read {scope,name}; list {scope?} (omit scope for both); propose {scope,title,body}. You cannot write durable memory directly — proposals are reviewed and promoted by the orchestrator.",
  parameters: {
    type: "object",
    properties: {
      op: { type: "string", enum: ["read", "list", "propose"] },
      scope: { type: "string", enum: ["global", "project"] },
      name: { type: "string" },
      title: { type: "string" },
      body: { type: "string" },
    },
    required: ["op"],
  },
  execute,
};

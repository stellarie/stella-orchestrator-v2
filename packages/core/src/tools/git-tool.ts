import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { ToolResult } from "@stella/shared";
import type { Tool, ToolContext } from "./types.js";

const pExecFile = promisify(execFile);

async function execute(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const op = String(args.op ?? "");
  let argv: string[];
  switch (op) {
    case "status":
      argv = ["status", "--short"];
      break;
    case "diff":
      argv = ["diff"];
      break;
    case "add":
      argv = ["add", String(args.path ?? "-A")];
      break;
    case "commit":
      argv = ["commit", "-m", String(args.message ?? "update")];
      break;
    default:
      return { ok: false, output: "", error: `unknown git op: ${op}` };
  }
  try {
    const { stdout, stderr } = await pExecFile("git", argv, { cwd: ctx.root, timeout: 30_000 });
    return { ok: true, output: [stdout, stderr].filter(Boolean).join("\n").trim() };
  } catch (e) {
    const err = e as { stdout?: string; stderr?: string; message?: string };
    return {
      ok: false,
      output: [err.stdout, err.stderr].filter(Boolean).join("\n").trim(),
      error: err.message ?? "git failed",
    };
  }
}

export const gitTool: Tool = {
  name: "git",
  description: "Run safe git operations (status, diff, add, commit) in the repo root.",
  parameters: {
    type: "object",
    properties: {
      op: { type: "string", enum: ["status", "diff", "add", "commit"] },
      path: { type: "string" },
      message: { type: "string" },
    },
    required: ["op"],
  },
  execute,
};

import type { WorkerDef } from "@stella/shared";
import { buildWorkerSystemPrompt } from "@stella/thinking";
import type { ChatMessage, LLMClient, LLMToolCall } from "../llm/types.js";
import type { ToolContext } from "../tools/types.js";
import type { ToolRegistry } from "../tools/registry.js";

export interface WorkerRunResult {
  output: string;
  iterations: number;
  escalated: boolean;
  toolCalls: LLMToolCall[];
}

export interface WorkerRunnerDeps {
  llm: LLMClient;
  registry: ToolRegistry;
  vaultDir: string;
  maxIterations?: number;
  /** Optional logger; called for each tool call so a worker's loop isn't opaque. */
  log?: (event: string, detail?: string) => void;
}

/**
 * Runs one DeepSeek worker: injects the how-claude-thinks framework as the system
 * prompt, then loops chat -> dispatch tool calls -> feed results, until the model
 * stops calling tools or the iteration cap is hit (which escalates). Logs each tool call.
 */
export class WorkerRunner {
  constructor(private readonly deps: WorkerRunnerDeps) {}

  async run(worker: WorkerDef, instruction: string, ctx: ToolContext): Promise<WorkerRunResult> {
    const system = buildWorkerSystemPrompt({
      role: worker.role,
      rolePrompt: worker.initialPrompt,
      vaultDir: this.deps.vaultDir,
      skills: worker.skills,
    });
    const tools = this.deps.registry.list().filter((t) => worker.tools.includes(t.name));
    const messages: ChatMessage[] = [{ role: "user", content: instruction }];
    const maxIterations = this.deps.maxIterations ?? 25;
    const allToolCalls: LLMToolCall[] = [];
    const log = this.deps.log ?? (() => {});

    for (let i = 1; i <= maxIterations; i++) {
      const res = await this.deps.llm.chat({ system, messages, tools });
      if (res.toolCalls.length === 0) {
        return { output: res.content, iterations: i, escalated: false, toolCalls: allToolCalls };
      }
      messages.push({ role: "assistant", content: res.content, toolCalls: res.toolCalls });
      for (const call of res.toolCalls) {
        allToolCalls.push(call);
        log("tool", `${worker.role}:${call.name}`);
        const result = await this.deps.registry.dispatch(call.name, call.arguments, ctx);
        messages.push({
          role: "tool",
          content: result.ok ? result.output : `ERROR: ${result.error ?? "tool failed"}`,
          toolCallId: call.id,
        });
      }
    }
    return { output: "", iterations: maxIterations, escalated: true, toolCalls: allToolCalls };
  }
}

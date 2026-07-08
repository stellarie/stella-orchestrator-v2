import type { WorkerDef } from "@stella/shared";
import { buildWorkerSystemPrompt } from "@stella/thinking";
import type { ChatMessage, LLMClient, LLMToolCall } from "../llm/types.js";
import type { ToolContext } from "../tools/types.js";
import type { ToolRegistry } from "../tools/registry.js";
import type { WorkerTracer } from "./trace.js";

export interface WorkerRunResult {
  output: string;
  iterations: number;
  escalated: boolean;
  toolCalls: LLMToolCall[];
  toolCounts: Record<string, number>;
  filesTouched: string[];
  tokens?: { prompt: number; completion: number };
  tracePath?: string;
}

export interface WorkerRunnerDeps {
  llm: LLMClient;
  registry: ToolRegistry;
  vaultDir: string;
  maxIterations?: number;
  /** Optional logger; called for each tool call so a worker's loop isn't opaque. */
  log?: (event: string, detail?: string) => void;
}

export interface WorkerRunOptions {
  tracer?: WorkerTracer;
}

function fileArg(call: LLMToolCall): string | null {
  const p = call.arguments.path ?? call.arguments.file;
  return typeof p === "string" ? p : null;
}

function summarize(role: string, iterations: number, counts: Record<string, number>, files: string[]): string {
  const tools = Object.entries(counts).map(([k, v]) => `${k}×${v}`).join(" ") || "none";
  const f = files.length ? `; files: ${[...new Set(files)].join(", ")}` : "";
  return `(${role} completed with no closing summary) — ${iterations} iterations, tools: ${tools}${f}`;
}

/**
 * Runs one DeepSeek worker: injects the how-claude-thinks framework + memory index as the
 * system prompt, then loops chat -> dispatch tool calls -> feed results, until the model stops
 * calling tools or the iteration cap is hit (which escalates). Never returns empty output:
 * falls back to the last non-empty content, then a synthesized tool-activity summary. Emits a
 * per-run trace (incl. reasoning) when a tracer is supplied.
 */
export class WorkerRunner {
  constructor(private readonly deps: WorkerRunnerDeps) {}

  async run(
    worker: WorkerDef,
    instruction: string,
    ctx: ToolContext,
    opts: WorkerRunOptions = {},
  ): Promise<WorkerRunResult> {
    const tracer = opts.tracer;
    const memoryIndex = ctx.memory ? await ctx.memory.compileIndex() : undefined;
    const system = buildWorkerSystemPrompt({
      role: worker.role,
      rolePrompt: worker.initialPrompt,
      vaultDir: this.deps.vaultDir,
      skills: worker.skills,
      memoryIndex,
    });
    const tools = this.deps.registry.list().filter((t) => worker.tools.includes(t.name));
    const messages: ChatMessage[] = [{ role: "user", content: instruction }];
    const maxIterations = this.deps.maxIterations ?? 25;
    const allToolCalls: LLMToolCall[] = [];
    const toolCounts: Record<string, number> = {};
    const filesTouched: string[] = [];
    const log = this.deps.log ?? (() => {});
    let lastNonEmpty = "";
    let lastTokens: { prompt: number; completion: number } | undefined;

    tracer?.emit({ t: "run_start", role: worker.role, instruction: instruction.slice(0, 500) });

    for (let i = 1; i <= maxIterations; i++) {
      const res = await this.deps.llm.chat({ system, messages, tools });
      lastTokens = res.usage ?? lastTokens;
      if (res.reasoning) tracer?.appendThinking(`## Iteration ${i}\n\n${res.reasoning}\n`);
      tracer?.emit({ t: "iteration", i, content: res.content, reasoning: res.reasoning ?? "" });
      if (res.content.trim()) lastNonEmpty = res.content;

      if (res.toolCalls.length === 0) {
        const output = res.content.trim()
          ? res.content
          : lastNonEmpty.trim()
            ? lastNonEmpty
            : summarize(worker.role, i, toolCounts, filesTouched);
        tracer?.emit({ t: "run_end", iterations: i, escalated: false, toolCounts, filesTouched, tokens: lastTokens, outputPreview: output.slice(0, 500) });
        return { output, iterations: i, escalated: false, toolCalls: allToolCalls, toolCounts, filesTouched, tokens: lastTokens, tracePath: tracer?.path };
      }

      messages.push({ role: "assistant", content: res.content, toolCalls: res.toolCalls });
      for (const call of res.toolCalls) {
        allToolCalls.push(call);
        toolCounts[call.name] = (toolCounts[call.name] ?? 0) + 1;
        const f = fileArg(call);
        if (f) filesTouched.push(f);
        log("tool", `${worker.role}:${call.name}`);
        tracer?.emit({ t: "tool_call", i, name: call.name, args: call.arguments });
        const result = await this.deps.registry.dispatch(call.name, call.arguments, ctx);
        tracer?.emit({ t: "tool_result", i, name: call.name, ok: result.ok, output: result.output.slice(0, 2000), error: result.error ?? null });
        messages.push({
          role: "tool",
          content: result.ok ? result.output : `ERROR: ${result.error ?? "tool failed"}`,
          toolCallId: call.id,
        });
      }
    }

    const escMsg = `[escalated: hit ${maxIterations} iterations without a final answer] last content: ${lastNonEmpty.slice(0, 500) || "(none)"}`;
    tracer?.emit({ t: "run_end", iterations: maxIterations, escalated: true, toolCounts, filesTouched, tokens: lastTokens, outputPreview: escMsg.slice(0, 500) });
    return { output: escMsg, iterations: maxIterations, escalated: true, toolCalls: allToolCalls, toolCounts, filesTouched, tokens: lastTokens, tracePath: tracer?.path };
  }
}

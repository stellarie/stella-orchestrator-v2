import type { WorkerDef } from "@stella/shared";
import { buildWorkerSystemPrompt } from "@stella/thinking";
import type { ChatMessage, LLMClient, LLMToolCall } from "../llm/types.js";
import type { ToolContext } from "../tools/types.js";
import type { ToolRegistry } from "../tools/registry.js";
import type { WorkerTracer } from "./trace.js";
import { validateWorkerOutput } from "./contract.js";

const CORRECTIVE_ITERATIONS = 5;

export interface WorkerRunResult {
  output: string;
  iterations: number;
  escalated: boolean;
  toolCalls: LLMToolCall[];
  toolCounts: Record<string, number>;
  filesTouched: string[];
  tokens?: { prompt: number; completion: number };
  tracePath?: string;
  valid: boolean;
  validationErrors: string[];
  corrected: boolean;
}

export interface WorkerRunnerDeps {
  llm: LLMClient;
  registry: ToolRegistry;
  vaultDir: string;
  maxIterations?: number;
  /** Optional logger; called for each tool call so a worker's loop isn't opaque. */
  log?: (event: string, detail?: string) => void;
  /** When true, inject the output contract and validate/enforce it (with one corrective retry). */
  enforceContract?: boolean;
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

function correctiveMessage(errors: string[]): string {
  return `Your final answer was rejected by the output-contract gate for these reasons:\n${errors.map((e) => `- ${e}`).join("\n")}\n\nResend a final answer that satisfies the contract (do more work with tools if an item isn't actually done). It must contain: ## Plan, ## Output (with the required role sections), and ## Completion Checklist where every item is checked [x] and carries a real \`proof:\`.`;
}

/**
 * Runs one DeepSeek worker: injects the how-claude-thinks framework, memory index, and (when
 * enforceContract) the output contract as the system prompt, then loops chat -> dispatch tools ->
 * feed results until a terminal answer. Never returns empty output. When enforcing, validates the
 * terminal answer against the per-role contract and allows one corrective retry before failing.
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
    const enforce = this.deps.enforceContract ?? false;
    const memoryIndex = ctx.memory ? await ctx.memory.compileIndex() : undefined;
    const system = buildWorkerSystemPrompt({
      role: worker.role,
      rolePrompt: worker.initialPrompt,
      vaultDir: this.deps.vaultDir,
      skills: worker.skills,
      memoryIndex,
      contract: enforce,
    });
    const tools = this.deps.registry.list().filter((t) => worker.tools.includes(t.name));
    const messages: ChatMessage[] = [{ role: "user", content: instruction }];
    const allToolCalls: LLMToolCall[] = [];
    const toolCounts: Record<string, number> = {};
    const filesTouched: string[] = [];
    const log = this.deps.log ?? (() => {});
    let lastNonEmpty = "";
    let lastTokens: { prompt: number; completion: number } | undefined;
    let firstAnnouncement = "";
    let corrected = false;
    let i = 0;
    let cap = this.deps.maxIterations ?? 25;

    tracer?.emit({ t: "run_start", role: worker.role, instruction: instruction.slice(0, 500) });

    // Outer loop lets us run one corrective attempt after a contract rejection.
    // eslint-disable-next-line no-constant-condition
    while (true) {
      let terminal: string | null = null;
      while (i < cap) {
        i++;
        const res = await this.deps.llm.chat({ system, messages, tools });
        if (i === 1) firstAnnouncement = res.content;
        lastTokens = res.usage ?? lastTokens;
        if (res.reasoning) tracer?.appendThinking(`## Iteration ${i}\n\n${res.reasoning}\n`);
        tracer?.emit({ t: "iteration", i, content: res.content, reasoning: res.reasoning ?? "" });
        if (res.content.trim()) lastNonEmpty = res.content;
        if (res.toolCalls.length === 0) {
          terminal = res.content.trim()
            ? res.content
            : lastNonEmpty.trim()
              ? lastNonEmpty
              : summarize(worker.role, i, toolCounts, filesTouched);
          break;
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

      // Escalation: hit the cap with no terminal answer.
      if (terminal === null) {
        const escMsg = `[escalated: hit ${i} iterations without a final answer] last content: ${lastNonEmpty.slice(0, 500) || "(none)"}`;
        tracer?.emit({ t: "run_end", iterations: i, escalated: true, valid: !enforce, toolCounts, filesTouched, tokens: lastTokens, outputPreview: escMsg.slice(0, 500) });
        return {
          output: escMsg,
          iterations: i,
          escalated: true,
          toolCalls: allToolCalls,
          toolCounts,
          filesTouched,
          tokens: lastTokens,
          tracePath: tracer?.path,
          valid: !enforce,
          validationErrors: enforce ? ["escalated: no contract-conformant output produced"] : [],
          corrected,
        };
      }

      // Not enforcing: return the terminal output as valid.
      if (!enforce) {
        tracer?.emit({ t: "run_end", iterations: i, escalated: false, valid: true, toolCounts, filesTouched, tokens: lastTokens, outputPreview: terminal.slice(0, 500) });
        return {
          output: terminal,
          iterations: i,
          escalated: false,
          toolCalls: allToolCalls,
          toolCounts,
          filesTouched,
          tokens: lastTokens,
          tracePath: tracer?.path,
          valid: true,
          validationErrors: [],
          corrected: false,
        };
      }

      const verdict = validateWorkerOutput({ role: worker.role, firstAnnouncement, finalOutput: terminal, filesTouched });
      tracer?.emit({ t: "contract", attempt: corrected ? 2 : 1, valid: verdict.valid, errors: verdict.errors });

      if (verdict.valid || corrected) {
        const output = verdict.valid ? terminal : `${terminal}\n\n[contract gate: INVALID]\n${verdict.errors.map((e) => `- ${e}`).join("\n")}`;
        tracer?.emit({ t: "run_end", iterations: i, escalated: false, valid: verdict.valid, toolCounts, filesTouched, tokens: lastTokens, outputPreview: output.slice(0, 500) });
        return {
          output,
          iterations: i,
          escalated: false,
          toolCalls: allToolCalls,
          toolCounts,
          filesTouched,
          tokens: lastTokens,
          tracePath: tracer?.path,
          valid: verdict.valid,
          validationErrors: verdict.errors,
          corrected,
        };
      }

      // Invalid on attempt 1 → one corrective retry. Show the worker its rejected answer + why.
      corrected = true;
      messages.push({ role: "assistant", content: terminal });
      messages.push({ role: "user", content: correctiveMessage(verdict.errors) });
      cap = i + CORRECTIVE_ITERATIONS;
    }
  }
}

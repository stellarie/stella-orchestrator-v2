import type { Mode, WorkerDef } from "@stella/shared";
import type { Blackboard } from "../blackboard/store.js";
import type { GateRunner } from "../gates/runner.js";
import type { ToolContext } from "../tools/types.js";
import type { WorkerRunner } from "../worker/runner.js";
import type { Orchestrator, StageContext } from "./orchestrator.js";

export type PipelineLog = (event: string, detail?: string) => void;

export interface PipelineDeps {
  orchestrator: Orchestrator;
  workers: WorkerRunner;
  gates: GateRunner;
  /** role -> WorkerDef for the DeepSeek doing-roles (researcher, coder, test-writer, documenter). */
  roster: Record<string, WorkerDef>;
  blackboard: Blackboard;
  maxReviewCycles?: number;
  /** Optional progress logger; called at each stage boundary. */
  log?: PipelineLog;
}

export interface PipelineResult {
  stages: string[];
  verdict: "PASS" | "ESCALATED";
  escalated: boolean;
  reviewCycles: number;
}

/**
 * The SDLC pipeline. Claude/DeepSeek (the orchestrator) reasons; DeepSeek workers do;
 * deterministic gates PROVE — and always run before the subjective judge.
 */
export async function runPipeline(
  deps: PipelineDeps,
  input: { root: string; instruction: string; mode: Mode },
): Promise<PipelineResult> {
  const { orchestrator, workers, gates, roster, blackboard } = deps;
  const log: PipelineLog = deps.log ?? (() => {});
  const maxReviewCycles = deps.maxReviewCycles ?? 3;
  const ctx: StageContext = {
    root: input.root,
    blackboard,
    instruction: input.instruction,
    mode: input.mode,
  };
  const toolCtx: ToolContext = { root: input.root, blackboard };
  const priorOutputs: Record<string, string> = {};
  const stages: string[] = [];

  const runWorker = async (role: string, instruction: string): Promise<string> => {
    const def = roster[role];
    if (!def) return "";
    const res = await workers.run(def, instruction, toolCtx);
    return res.output;
  };

  const record = async (name: string, content: string): Promise<void> => {
    priorOutputs[name] = content;
    stages.push(name);
    log(name);
    await blackboard.write(`${name}.md`, content);
  };

  log("pipeline.start", input.instruction);
  // Eager: create the blackboard immediately so it exists from t=0 (visibility during the first worker).
  await blackboard.write("task.md", input.instruction);

  // 1. research (worker) -> 2-4. reasoning (orchestrator)
  await record("research", await runWorker("researcher", input.instruction));
  await record("architect", await orchestrator.reason("architect", ctx, priorOutputs));
  await record("plan", await orchestrator.reason("plan", ctx, priorOutputs));
  await record("test-strategy", await orchestrator.reason("test-strategy", ctx, priorOutputs));

  let passed = false;
  let reviewCycles = 0;
  while (reviewCycles < maxReviewCycles) {
    reviewCycles++;
    // 5. implement + write tests (workers)
    await record(`implement-${reviewCycles}`, await runWorker("coder", input.instruction));
    await record(`test-write-${reviewCycles}`, await runWorker("test-writer", input.instruction));
    // 6. deterministic gates — BEFORE the judge
    const gateResults = await gates.run();
    stages.push(`gates-${reviewCycles}`);
    const gateLine = gateResults.map((g) => `${g.kind}: ${g.passed ? "PASS" : "FAIL"}`).join(", ") || "no gates";
    log(`gates-${reviewCycles}`, gateLine);
    await blackboard.write(
      `gates-${reviewCycles}.md`,
      gateResults.map((g) => `${g.kind}: ${g.passed ? "PASS" : "FAIL"}`).join("\n"),
    );
    // 7. judge (only after gates)
    const j = await orchestrator.judge(ctx, gateResults, priorOutputs);
    stages.push(`review-${reviewCycles}`);
    log(`review-${reviewCycles}`, j.verdict);
    await blackboard.write(`review-${reviewCycles}.md`, `${j.verdict}\n${j.notes}`);
    if (j.verdict === "PASS") {
      passed = true;
      break;
    }
  }

  if (!passed) {
    log("pipeline.done", "ESCALATED");
    return { stages, verdict: "ESCALATED", escalated: true, reviewCycles };
  }
  // 8. document (worker)
  await record("document", await runWorker("documenter", input.instruction));
  log("pipeline.done", "PASS");
  return { stages, verdict: "PASS", escalated: false, reviewCycles };
}

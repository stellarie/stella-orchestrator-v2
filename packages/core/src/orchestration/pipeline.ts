import type { Mode, ReviewFinding, WorkerDef } from "@stella/shared";
import type { Blackboard } from "../blackboard/store.js";
import type { GateRunner } from "../gates/runner.js";
import type { ToolContext } from "../tools/types.js";
import type { WorkerRunner } from "../worker/runner.js";
import type { Orchestrator, StageContext } from "./orchestrator.js";
import { composeReviewRework, composeReviewerInstruction, formatReport, readDraftFindings } from "./review-io.js";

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
  openFindings: ReviewFinding[];
}

function designContext(priorOutputs: Record<string, string>): string {
  return [
    `Architecture:\n${priorOutputs.architect ?? ""}`,
    `Plan:\n${priorOutputs.plan ?? ""}`,
    `Test strategy:\n${priorOutputs["test-strategy"] ?? ""}`,
  ].join("\n\n");
}

/** The coder's instruction: role-scoped design context, and on rework the SPECIFIC gate failures to fix. */
export function composeCoderInstruction(
  task: string,
  priorOutputs: Record<string, string>,
  cycle: number,
  lastGateFailure: string,
  reviewRework: string,
): string {
  const parts = [`Task: ${task}`, designContext(priorOutputs)];
  if (cycle > 1) {
    parts.push(
      `REWORK cycle ${cycle}. The previous attempt FAILED these gates:\n${lastGateFailure}\n\n` +
        `Reviewer rework — fix EVERY item:\n${reviewRework || "(no contract findings; fix the gate failures above)"}\n\n` +
        `Fix these SPECIFIC issues incrementally. Keep what already compiles; do NOT rebuild from scratch ` +
        `or you risk regressing working code.`,
    );
  }
  return parts.join("\n\n");
}

/** Lines that signal an actual error/failure in gate output (tsc, eslint, vitest, build). */
const ERROR_LINE =
  /error TS\d+|(?:^|\s)error(?:\s|:)|\bFAIL(?:ED)?\b|[✗✘×✖]|AssertionError|\bExpected\b|\bReceived\b|\(\d+,\d+\)|:\d+:\d+/i;

/**
 * Pull the salient error lines out of raw gate (compiler/test) output so a rework coder
 * gets the specific failures up front. Returns "" if nothing looks like an error — the
 * caller then falls back to the full verbatim output.
 */
export function extractSalientErrors(output: string, max = 40): string {
  const hits = output.split(/\r?\n/).filter((l) => l.trim() !== "" && ERROR_LINE.test(l));
  if (hits.length === 0) return "";
  const picked = hits.slice(0, max);
  const more = hits.length > max ? `\n… +${hits.length - max} more error line(s)` : "";
  return picked.join("\n") + more;
}

export function composeTestWriterInstruction(task: string, priorOutputs: Record<string, string>): string {
  return [
    `Task: ${task}`,
    `Test strategy:\n${priorOutputs["test-strategy"] ?? ""}`,
    `Write or adjust tests to match the strategy and the implemented code.`,
  ].join("\n\n");
}

export function composeDocumentInstruction(task: string, priorOutputs: Record<string, string>): string {
  return [`Task: ${task}`, `Plan:\n${priorOutputs.plan ?? ""}`, `Document the delivered work concisely.`].join("\n\n");
}

/**
 * The SDLC pipeline. Claude/DeepSeek (the orchestrator) reasons; DeepSeek workers do;
 * deterministic gates PROVE — and always run before the subjective judge. Rework cycles
 * feed the coder the specific gate failures so it fixes incrementally instead of rebuilding.
 */
export async function runPipeline(
  deps: PipelineDeps,
  input: { root: string; instruction: string; mode: Mode },
): Promise<PipelineResult> {
  const { orchestrator, workers, gates, roster, blackboard } = deps;
  const log: PipelineLog = deps.log ?? (() => {});
  const maxReviewCycles = deps.maxReviewCycles ?? 4;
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
  let lastGateFailure = "";
  let reviewRework = "";
  let openFindings: ReviewFinding[] = [];
  while (reviewCycles < maxReviewCycles) {
    reviewCycles++;
    // 5. implement + write tests (rework cycles get the gate failures + per-unit findings)
    const coderInstruction = composeCoderInstruction(
      input.instruction,
      priorOutputs,
      reviewCycles,
      lastGateFailure,
      reviewRework,
    );
    await record(`implement-${reviewCycles}`, await runWorker("coder", coderInstruction));
    await record(
      `test-write-${reviewCycles}`,
      await runWorker("test-writer", composeTestWriterInstruction(input.instruction, priorOutputs)),
    );

    // 6. deterministic gates — BEFORE any review
    const gateResults = await gates.run();
    stages.push(`gates-${reviewCycles}`);
    const gateLine = gateResults.map((g) => `${g.kind}: ${g.passed ? "PASS" : "FAIL"}`).join(", ") || "no gates";
    log(`gates-${reviewCycles}`, gateLine);
    await blackboard.write(
      `gates-${reviewCycles}.md`,
      gateResults.map((g) => `${g.kind}: ${g.passed ? "PASS" : "FAIL"}\n${g.output}`).join("\n\n"),
    );
    const allGatesPass = gateResults.every((g) => g.passed);
    lastGateFailure =
      gateResults
        .filter((g) => !g.passed)
        .map((g) => {
          const key = extractSalientErrors(g.output);
          return key
            ? `${g.kind}:\n▶ Key errors:\n${key}\n\nFull output:\n${g.output}`
            : `${g.kind}:\n${g.output}`;
        })
        .join("\n\n") || "(all gates passed)";

    // Red gate: rework on the gate failures; do NOT audit broken code.
    if (!allGatesPass) {
      reviewRework = "";
      openFindings = [];
      log(`review-${reviewCycles}`, "SKIPPED (gates red)");
      continue;
    }

    // 7. review (hybrid): reviewer worker drafts findings -> orchestrator curates -> confirmed set.
    await runWorker("reviewer", composeReviewerInstruction(input.instruction, priorOutputs));
    const draft = await readDraftFindings(blackboard);
    const report = await orchestrator.review(ctx, gateResults, draft, priorOutputs);
    openFindings = report.findings;
    stages.push(`review-${reviewCycles}`);
    log(`review-${reviewCycles}`, report.findings.length === 0 ? "PASS" : `${report.findings.length} findings`);
    await blackboard.write(`review-${reviewCycles}.md`, formatReport(report));

    // 8. PASS only when the orchestrator-confirmed finding set is empty.
    if (report.findings.length === 0) {
      passed = true;
      break;
    }
    reviewRework = composeReviewRework(report.findings);
  }

  if (!passed) {
    await blackboard.write(
      "review-open-findings.md",
      openFindings.length ? formatReport({ findings: openFindings }) : `# Escalated on gate failure\n\n${lastGateFailure}`,
    );
    log("pipeline.done", "ESCALATED");
    return { stages, verdict: "ESCALATED", escalated: true, reviewCycles, openFindings };
  }
  // 9. document (worker)
  await record("document", await runWorker("documenter", composeDocumentInstruction(input.instruction, priorOutputs)));
  log("pipeline.done", "PASS");
  return { stages, verdict: "PASS", escalated: false, reviewCycles, openFindings: [] };
}

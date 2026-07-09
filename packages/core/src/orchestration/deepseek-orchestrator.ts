import type { GateResult, ReviewFinding, ReviewReport } from "@stella/shared";
import type { LLMClient } from "../llm/types.js";
import type { Orchestrator, ReasonStage, StageContext } from "./orchestrator.js";
import { parseReviewReport } from "./review-io.js";

const STAGE_PROMPTS: Record<ReasonStage, string> = {
  architect: "You are the ARCHITECT. Decide the design; write requirements and exact contracts.",
  plan: "You are the PLANNER. Decompose the work into risk-ordered, namespace-safe units.",
  "test-strategy": "You are the TEST STRATEGIST. Define acceptance criteria and a test plan per unit.",
  review: "You are the REVIEWER.",
};

function summarize(outputs: Record<string, string>): string {
  return Object.entries(outputs)
    .map(([k, v]) => `## ${k}\n${v.slice(0, 500)}`)
    .join("\n\n");
}

/** Plays the reasoning/judging role using a DeepSeek (LLMClient) backend. Injectable for tests. */
export class DeepSeekOrchestrator implements Orchestrator {
  constructor(private readonly llm: LLMClient) {}

  async reason(
    stage: ReasonStage,
    ctx: StageContext,
    priorOutputs: Record<string, string>,
  ): Promise<string> {
    const res = await this.llm.chat({
      system: STAGE_PROMPTS[stage],
      messages: [
        { role: "user", content: `Task: ${ctx.instruction}\n\nPrior outputs:\n${summarize(priorOutputs)}` },
      ],
    });
    return res.content;
  }

  async review(
    ctx: StageContext,
    gateResults: GateResult[],
    draftFindings: ReviewFinding[],
    priorOutputs: Record<string, string>,
  ): Promise<ReviewReport> {
    const gatesSummary = gateResults.map((g) => `${g.kind}: ${g.passed ? "PASS" : "FAIL"}`).join("\n");
    const res = await this.llm.chat({
      system:
        "You are the REVIEW CURATOR. A reviewer drafted findings by checking the delivered code against the design. " +
        "Validate them: drop hallucinations and duplicates, KEEP real contract/plan violations, and ADD any obvious miss. " +
        'Return ONLY JSON {"findings":[...]} where each finding has severity, ref, file, line?, problem, requiredFix, unit. ' +
        "An empty findings array means the code fully conforms.",
      messages: [
        {
          role: "user",
          content:
            `Task: ${ctx.instruction}\nGates:\n${gatesSummary}\n\n` +
            `Draft findings:\n${JSON.stringify(draftFindings, null, 2)}\n\n` +
            `Design + outputs:\n${summarize(priorOutputs)}`,
        },
      ],
    });
    // Conservative fallback: an unparseable curation keeps the draft (never a false PASS).
    return parseReviewReport(res.content) ?? { findings: draftFindings };
  }
}

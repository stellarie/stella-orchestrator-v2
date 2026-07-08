import type { GateResult } from "@stella/shared";
import type { LLMClient } from "../llm/types.js";
import type { JudgeVerdict, Orchestrator, ReasonStage, StageContext } from "./orchestrator.js";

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

function parseVerdict(text: string, allGatesPass: boolean): "PASS" | "REWORK" {
  if (!allGatesPass) return "REWORK"; // a machine gate failed — the judge cannot PASS
  const upper = text.toUpperCase();
  if (/\bREWORK\b/.test(upper)) return "REWORK";
  if (/\bPASS\b/.test(upper)) return "PASS";
  return "REWORK"; // default to caution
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

  async judge(
    ctx: StageContext,
    gateResults: GateResult[],
    priorOutputs: Record<string, string>,
  ): Promise<JudgeVerdict> {
    const gatesSummary = gateResults.map((g) => `${g.kind}: ${g.passed ? "PASS" : "FAIL"}`).join("\n");
    const allGatesPass = gateResults.every((g) => g.passed);
    const res = await this.llm.chat({
      system:
        "You are the REVIEWER. Deterministic gates already ran. Judge intent/contract conformance only. First line: PASS or REWORK. Then notes.",
      messages: [
        {
          role: "user",
          content: `Task: ${ctx.instruction}\nGates:\n${gatesSummary}\n\nOutputs:\n${summarize(priorOutputs)}`,
        },
      ],
    });
    return { verdict: parseVerdict(res.content, allGatesPass), notes: res.content };
  }
}

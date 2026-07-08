import type { GateResult, Mode } from "@stella/shared";
import type { Blackboard } from "../blackboard/store.js";

export interface StageContext {
  root: string;
  blackboard: Blackboard;
  instruction: string;
  mode: Mode;
}

export type ReasonStage = "architect" | "plan" | "test-strategy" | "review";

export interface JudgeVerdict {
  verdict: "PASS" | "REWORK";
  notes: string;
}

/**
 * The reasoning brain of a run. In autonomous mode this is DeepSeek-backed; in
 * Claude-Code mode the equivalent logic lives in the SKILL and Claude plays this role.
 */
export interface Orchestrator {
  reason(stage: ReasonStage, ctx: StageContext, priorOutputs: Record<string, string>): Promise<string>;
  judge(
    ctx: StageContext,
    gateResults: GateResult[],
    priorOutputs: Record<string, string>,
  ): Promise<JudgeVerdict>;
}

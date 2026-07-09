import type { GateResult, Mode, ReviewFinding, ReviewReport } from "@stella/shared";
import type { Blackboard } from "../blackboard/store.js";

export interface StageContext {
  root: string;
  blackboard: Blackboard;
  instruction: string;
  mode: Mode;
}

export type ReasonStage = "architect" | "plan" | "test-strategy" | "review";

/**
 * The reasoning brain of a run. In autonomous mode this is DeepSeek-backed; in
 * Claude-Code mode the equivalent logic lives in the SKILL and Claude plays this role.
 */
export interface Orchestrator {
  reason(stage: ReasonStage, ctx: StageContext, priorOutputs: Record<string, string>): Promise<string>;
  /**
   * Reviews the reviewer's draft findings against the design and returns the
   * CONFIRMED set. An empty `findings` array is the only thing that passes.
   */
  review(
    ctx: StageContext,
    gateResults: GateResult[],
    draftFindings: ReviewFinding[],
    priorOutputs: Record<string, string>,
  ): Promise<ReviewReport>;
}

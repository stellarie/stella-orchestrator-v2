import { describe, it, expect } from "vitest";
import type { GateResult, ReviewFinding } from "@stella/shared";
import { MockLLMClient } from "../llm/mock.js";
import { Blackboard } from "../blackboard/store.js";
import { DeepSeekOrchestrator } from "./deepseek-orchestrator.js";
import type { StageContext } from "./orchestrator.js";

const ctx: StageContext = {
  root: "/tmp",
  blackboard: new Blackboard("/tmp"),
  instruction: "do X",
  mode: "auto",
};
const gatesPass: GateResult[] = [{ kind: "test", passed: true, output: "" }];
const draft: ReviewFinding[] = [
  { severity: "major", ref: "manifest: foo()", file: "src/a.ts", problem: "missing", requiredFix: "add foo()", unit: "src/a.ts" },
];

describe("DeepSeekOrchestrator", () => {
  it("returns the model content for a reasoning stage", async () => {
    const orch = new DeepSeekOrchestrator(new MockLLMClient([{ content: "the design", toolCalls: [] }]));
    expect(await orch.reason("architect", ctx, {})).toBe("the design");
  });

  it("curates the draft into the confirmed set the model returns", async () => {
    const orch = new DeepSeekOrchestrator(new MockLLMClient([{ content: '{"findings":[]}', toolCalls: [] }]));
    const report = await orch.review(ctx, gatesPass, draft, {});
    expect(report.findings).toEqual([]);
  });

  it("falls back to the draft findings when the curation output is unparseable", async () => {
    const orch = new DeepSeekOrchestrator(new MockLLMClient([{ content: "not json", toolCalls: [] }]));
    const report = await orch.review(ctx, gatesPass, draft, {});
    expect(report.findings).toEqual(draft);
  });
});

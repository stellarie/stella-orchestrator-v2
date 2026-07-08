import { describe, it, expect } from "vitest";
import type { GateResult } from "@stella/shared";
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
const gatesFail: GateResult[] = [{ kind: "test", passed: false, output: "1 failing" }];

describe("DeepSeekOrchestrator", () => {
  it("returns the model content for a reasoning stage", async () => {
    const orch = new DeepSeekOrchestrator(new MockLLMClient([{ content: "the design", toolCalls: [] }]));
    expect(await orch.reason("architect", ctx, {})).toBe("the design");
  });

  it("passes when gates pass and the model says PASS", async () => {
    const orch = new DeepSeekOrchestrator(new MockLLMClient([{ content: "PASS - looks good", toolCalls: [] }]));
    expect((await orch.judge(ctx, gatesPass, {})).verdict).toBe("PASS");
  });

  it("forces REWORK when a gate failed, even if the model says PASS", async () => {
    const orch = new DeepSeekOrchestrator(new MockLLMClient([{ content: "PASS", toolCalls: [] }]));
    expect((await orch.judge(ctx, gatesFail, {})).verdict).toBe("REWORK");
  });
});

import { describe, it, expect } from "vitest";
import { GateResultSchema, RunStateSchema } from "./run.js";

describe("run schemas", () => {
  it("parses a gate result", () => {
    const g = GateResultSchema.parse({ kind: "test", passed: false, output: "1 failing" });
    expect(g.passed).toBe(false);
  });
  it("defaults iterations to empty and escalated to false", () => {
    const s = RunStateSchema.parse({ runId: "r1", stage: "implement", mode: "delegated" });
    expect(s.escalated).toBe(false);
    expect(s.iterations).toEqual({});
  });
});

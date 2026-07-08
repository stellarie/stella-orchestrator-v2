import { describe, it, expect } from "vitest";
import { WorkerDefSchema } from "./worker.js";

const valid = {
  role: "coder",
  initialPrompt: "You implement code.",
  skills: ["namespace-scope-lock"],
  tools: ["fs", "shell"],
  model: { name: "deepseek-v4-pro", thinking: true, reasoningEffort: "max", maxOutputTokens: 216000 },
};

describe("WorkerDef", () => {
  it("parses a valid worker", () => {
    expect(WorkerDefSchema.parse(valid).role).toBe("coder");
  });
  it("rejects a bad reasoningEffort", () => {
    expect(() =>
      WorkerDefSchema.parse({ ...valid, model: { ...valid.model, reasoningEffort: "ultra" } }),
    ).toThrow();
  });
});

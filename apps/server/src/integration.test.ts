import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { MockLLMClient, DeepSeekOrchestrator, runPipeline } from "@stella/core";
import { buildPrimitives } from "./primitives.js";

const vaultDir = fileURLToPath(new URL("../../../packages/thinking/src/fixtures", import.meta.url));
const sampleTarget = fileURLToPath(new URL("../../../sample-target", import.meta.url));

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "integ-"));
  cpSync(sampleTarget, root, { recursive: true });
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const ARTIFACTS = [
  "task.md",
  "research.md",
  "architect.md",
  "plan.md",
  "test-strategy.md",
  "implement-1.md",
  "gates-1.md",
  "review-1.md",
  "document.md",
];

describe("full pipeline integration (MOCK, against sample-target)", () => {
  it("produces the complete blackboard artifact set and a PASS verdict", async () => {
    const llm = new MockLLMClient(Array.from({ length: 14 }, () => ({ content: "PASS", toolCalls: [] })));
    const prim = buildPrimitives(root, {
      vaultDir,
      llm,
      gateRunScript: async () => ({ ok: true, output: "" }),
    });
    const orchestrator = new DeepSeekOrchestrator(llm);

    const result = await runPipeline(
      {
        orchestrator,
        workers: prim.workers,
        gates: prim.gates,
        roster: prim.roster,
        blackboard: prim.blackboard,
        maxReviewCycles: 2,
      },
      { root, instruction: "add a greeting function", mode: "delegated" },
    );

    expect(result.verdict).toBe("PASS");
    expect(result.escalated).toBe(false);

    const files = await prim.blackboard.list();
    for (const artifact of ARTIFACTS) {
      expect(files).toContain(artifact);
    }
  });
});

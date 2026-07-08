import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { WorkerDef } from "@stella/shared";
import { MockLLMClient } from "../llm/mock.js";
import { ToolRegistry } from "../tools/registry.js";
import { blackboardTool } from "../tools/blackboard-tool.js";
import { WorkerRunner } from "../worker/runner.js";
import { GateRunner } from "../gates/runner.js";
import { Blackboard } from "../blackboard/store.js";
import { runPipeline, type PipelineDeps } from "./pipeline.js";
import type { JudgeVerdict, Orchestrator } from "./orchestrator.js";

const vaultDir = fileURLToPath(new URL("../../../thinking/src/fixtures", import.meta.url));

function worker(role: WorkerDef["role"]): WorkerDef {
  return {
    role,
    initialPrompt: `${role} prompt`,
    skills: [],
    tools: [],
    model: { name: "deepseek-v4-pro", thinking: true, reasoningEffort: "max", maxOutputTokens: 100 },
  };
}

class MockOrchestrator implements Orchestrator {
  constructor(
    private readonly timeline: string[],
    private readonly verdicts: JudgeVerdict[],
  ) {}
  async reason(stage: string): Promise<string> {
    this.timeline.push(`reason:${stage}`);
    return `${stage} output`;
  }
  async judge(): Promise<JudgeVerdict> {
    this.timeline.push("judge");
    return this.verdicts.shift() ?? { verdict: "PASS", notes: "" };
  }
}

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pipe-"));
  writeFileSync(join(root, "package.json"), JSON.stringify({ scripts: { typecheck: "x", test: "y" } }));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function makeDeps(timeline: string[], verdicts: JudgeVerdict[]): PipelineDeps {
  const workers = new WorkerRunner({ llm: new MockLLMClient([]), registry: new ToolRegistry().register(blackboardTool), vaultDir });
  const gates = new GateRunner(root, {
    runScript: async (s) => {
      timeline.push(`gate:${s}`);
      return { ok: true, output: "" };
    },
  });
  return {
    orchestrator: new MockOrchestrator(timeline, verdicts),
    workers,
    gates,
    roster: {
      researcher: worker("researcher"),
      coder: worker("coder"),
      "test-writer": worker("test-writer"),
      documenter: worker("documenter"),
    },
    blackboard: new Blackboard(root),
    maxReviewCycles: 3,
  };
}

describe("runPipeline", () => {
  it("runs stages in order, gates before the judge, and documents on PASS", async () => {
    const timeline: string[] = [];
    const deps = makeDeps(timeline, [{ verdict: "PASS", notes: "ok" }]);
    const res = await runPipeline(deps, { root, instruction: "add feature X", mode: "delegated" });

    expect(res.verdict).toBe("PASS");
    expect(res.escalated).toBe(false);
    expect(res.stages).toContain("research");
    expect(res.stages).toContain("architect");
    expect(res.stages).toContain("document");

    // the load-bearing invariant: a gate ran before the judge
    const firstGate = timeline.findIndex((e) => e.startsWith("gate:"));
    const firstJudge = timeline.indexOf("judge");
    expect(firstGate).toBeGreaterThanOrEqual(0);
    expect(firstGate).toBeLessThan(firstJudge);

    // blackboard artifact landed
    expect(await deps.blackboard.read("architect.md")).toBe("architect output");
  });

  it("escalates after maxReviewCycles of REWORK and does not document", async () => {
    const timeline: string[] = [];
    const deps = makeDeps(timeline, [
      { verdict: "REWORK", notes: "" },
      { verdict: "REWORK", notes: "" },
      { verdict: "REWORK", notes: "" },
    ]);
    const res = await runPipeline(deps, { root, instruction: "x", mode: "auto" });

    expect(res.verdict).toBe("ESCALATED");
    expect(res.escalated).toBe(true);
    expect(res.reviewCycles).toBe(3);
    expect(res.stages).not.toContain("document");
  });

  it("emits stage log events when a logger is provided", async () => {
    const events: string[] = [];
    const deps: PipelineDeps = {
      ...makeDeps([], [{ verdict: "PASS", notes: "" }]),
      log: (e) => events.push(e),
    };
    await runPipeline(deps, { root, instruction: "x", mode: "auto" });
    expect(events).toContain("pipeline.start");
    expect(events).toContain("architect");
    expect(events).toContain("document");
    expect(events).toContain("pipeline.done");
  });
});

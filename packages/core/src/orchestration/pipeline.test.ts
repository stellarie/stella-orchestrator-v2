import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ReviewReport, WorkerDef } from "@stella/shared";
import { MockLLMClient } from "../llm/mock.js";
import { ToolRegistry } from "../tools/registry.js";
import { blackboardTool } from "../tools/blackboard-tool.js";
import { WorkerRunner } from "../worker/runner.js";
import { GateRunner } from "../gates/runner.js";
import { Blackboard } from "../blackboard/store.js";
import { runPipeline, composeCoderInstruction, extractSalientErrors, type PipelineDeps } from "./pipeline.js";
import type { Orchestrator } from "./orchestrator.js";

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
    private readonly reports: ReviewReport[],
  ) {}
  async reason(stage: string): Promise<string> {
    this.timeline.push(`reason:${stage}`);
    return `${stage} output`;
  }
  async review(): Promise<ReviewReport> {
    this.timeline.push("review");
    return this.reports.shift() ?? { findings: [] };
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

function makeDeps(
  timeline: string[],
  reports: ReviewReport[],
  gateOk = true,
): { deps: PipelineDeps; workerLLM: MockLLMClient } {
  const workerLLM = new MockLLMClient([]);
  const workers = new WorkerRunner({
    llm: workerLLM,
    registry: new ToolRegistry().register(blackboardTool),
    vaultDir,
  });
  const gates = new GateRunner(root, {
    runScript: async (s) => {
      timeline.push(`gate:${s}`);
      return { ok: gateOk, output: gateOk ? "" : "boom" };
    },
  });
  const deps: PipelineDeps = {
    orchestrator: new MockOrchestrator(timeline, reports),
    workers,
    gates,
    roster: {
      researcher: worker("researcher"),
      coder: worker("coder"),
      "test-writer": worker("test-writer"),
      reviewer: worker("reviewer"),
      documenter: worker("documenter"),
    },
    blackboard: new Blackboard(root),
    maxReviewCycles: 3,
  };
  return { deps, workerLLM };
}

describe("runPipeline", () => {
  it("runs stages in order, gates before the review, and documents on PASS", async () => {
    const timeline: string[] = [];
    const { deps } = makeDeps(timeline, [{ findings: [] }]);
    const res = await runPipeline(deps, { root, instruction: "add feature X", mode: "delegated" });

    expect(res.verdict).toBe("PASS");
    expect(res.escalated).toBe(false);
    expect(res.openFindings).toEqual([]);
    expect(res.stages).toContain("research");
    expect(res.stages).toContain("architect");
    expect(res.stages).toContain("document");

    const firstGate = timeline.findIndex((e) => e.startsWith("gate:"));
    const firstReview = timeline.indexOf("review");
    expect(firstGate).toBeGreaterThanOrEqual(0);
    expect(firstGate).toBeLessThan(firstReview);

    expect(await deps.blackboard.read("architect.md")).toBe("architect output");
  });

  it("loops until the confirmed finding set is empty, feeding the coder the specific findings", async () => {
    const timeline: string[] = [];
    const finding = {
      severity: "blocker" as const,
      ref: "manifest: foo()",
      file: "src/a.ts",
      problem: "missing",
      requiredFix: "add foo()",
      unit: "src/a.ts",
    };
    const { deps, workerLLM } = makeDeps(timeline, [{ findings: [finding] }, { findings: [] }]);
    const res = await runPipeline(deps, { root, instruction: "x", mode: "auto" });

    expect(res.verdict).toBe("PASS");
    expect(res.reviewCycles).toBe(2);
    // the cycle-2 coder was handed the specific violation to fix
    expect(workerLLM.calls.some((c) => (c.messages[0]?.content ?? "").includes("manifest: foo()"))).toBe(true);
  });

  it("escalates after maxReviewCycles of open findings, surfacing them, and does not document", async () => {
    const timeline: string[] = [];
    const finding = {
      severity: "major" as const,
      ref: "plan: B2",
      file: "src/b.ts",
      problem: "half-built",
      requiredFix: "finish B2",
      unit: "src/b.ts",
    };
    const { deps } = makeDeps(timeline, [{ findings: [finding] }, { findings: [finding] }, { findings: [finding] }]);
    const res = await runPipeline(deps, { root, instruction: "x", mode: "auto" });

    expect(res.verdict).toBe("ESCALATED");
    expect(res.escalated).toBe(true);
    expect(res.reviewCycles).toBe(3);
    expect(res.openFindings).toHaveLength(1);
    expect(res.stages).not.toContain("document");
    expect(await deps.blackboard.read("review-open-findings.md")).toContain("plan: B2");
  });

  it("on a red gate, reworks on the gates and never runs the review", async () => {
    const timeline: string[] = [];
    const { deps } = makeDeps(timeline, [], false);
    const res = await runPipeline(deps, { root, instruction: "x", mode: "auto" });

    expect(res.verdict).toBe("ESCALATED");
    expect(res.openFindings).toEqual([]);
    expect(timeline).not.toContain("review");
    expect(await deps.blackboard.read("review-open-findings.md")).toContain("Escalated on gate failure");
  });

  it("emits stage log events when a logger is provided", async () => {
    const events: string[] = [];
    const { deps } = makeDeps([], [{ findings: [] }]);
    deps.log = (e) => events.push(e);
    await runPipeline(deps, { root, instruction: "x", mode: "auto" });
    expect(events).toContain("pipeline.start");
    expect(events).toContain("architect");
    expect(events).toContain("document");
    expect(events).toContain("pipeline.done");
  });
});

describe("composeCoderInstruction", () => {
  const prior = { architect: "ARCH", plan: "PLAN", "test-strategy": "TESTS" };

  it("includes design context and no rework note on cycle 1", () => {
    const c1 = composeCoderInstruction("build X", prior, 1, "", "");
    expect(c1).toContain("Task: build X");
    expect(c1).toContain("PLAN");
    expect(c1).not.toContain("REWORK");
  });

  it("embeds the gate failures and the per-unit rework on rework cycles", () => {
    const c2 = composeCoderInstruction("build X", prior, 2, "typecheck:\nerror TS2304", "rework for src/a.ts: add foo()");
    expect(c2).toContain("REWORK cycle 2");
    expect(c2).toContain("error TS2304");
    expect(c2).toContain("rework for src/a.ts: add foo()");
    expect(c2).toContain("do NOT rebuild");
  });
});

describe("extractSalientErrors", () => {
  it("keeps tsc + vitest error lines and drops progress noise", () => {
    const out = [
      "> tsc --noEmit",
      "compiling...",
      "src/a.ts(42,10): error TS2304: Cannot find name 'foo'.",
      "some unrelated progress line",
      "FAIL src/a.test.ts > does the thing",
      "AssertionError: expected 1 to be 2",
      "done in 3s",
    ].join("\n");
    const s = extractSalientErrors(out);
    expect(s).toContain("error TS2304");
    expect(s).toContain("FAIL src/a.test.ts");
    expect(s).toContain("AssertionError");
    expect(s).not.toContain("unrelated progress");
    expect(s).not.toContain("compiling...");
  });

  it("caps the number of lines and notes the remainder", () => {
    const out = Array.from({ length: 50 }, (_, i) => `src/x.ts(${i + 1},1): error TS1000: boom`).join("\n");
    const s = extractSalientErrors(out, 10);
    expect(s.split("\n").filter((l) => l.includes("error TS")).length).toBe(10);
    expect(s).toContain("+40 more");
  });

  it("returns empty when nothing looks like an error", () => {
    expect(extractSalientErrors("all good, building...\ndone")).toBe("");
  });
});

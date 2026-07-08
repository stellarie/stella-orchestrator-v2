import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { WorkerDef } from "@stella/shared";
import { MockLLMClient } from "../llm/mock.js";
import { ToolRegistry } from "../tools/registry.js";
import { fsTool } from "../tools/fs-tool.js";
import { WorkerRunner } from "./runner.js";

// The injector needs a vault dir; the thinking package's fixtures are small and deterministic.
const vaultDir = fileURLToPath(new URL("../../../thinking/src/fixtures", import.meta.url));

const coder: WorkerDef = {
  role: "coder",
  initialPrompt: "Implement.",
  skills: [],
  tools: ["fs"],
  model: { name: "deepseek-v4-pro", thinking: true, reasoningEffort: "max", maxOutputTokens: 1000 },
};

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "worker-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("WorkerRunner", () => {
  it("executes a tool call, then finishes and returns the final text", async () => {
    const llm = new MockLLMClient([
      {
        content: "",
        toolCalls: [{ id: "1", name: "fs", arguments: { op: "write", path: "out.txt", content: "done" } }],
      },
      { content: "Finished.", toolCalls: [] },
    ]);
    const registry = new ToolRegistry().register(fsTool);
    const res = await new WorkerRunner({ llm, registry, vaultDir }).run(coder, "write out.txt", { root });

    expect(res.output).toBe("Finished.");
    expect(res.iterations).toBe(2);
    expect(res.escalated).toBe(false);
    const read = await fsTool.execute({ op: "read", path: "out.txt" }, { root });
    expect(read.output).toBe("done");
  });

  it("escalates when the model never stops calling tools", async () => {
    const spin = {
      content: "",
      toolCalls: [{ id: "x", name: "fs", arguments: { op: "list", path: "." } }],
    };
    const llm = new MockLLMClient(Array.from({ length: 10 }, () => spin));
    const registry = new ToolRegistry().register(fsTool);
    const res = await new WorkerRunner({ llm, registry, vaultDir, maxIterations: 3 }).run(
      coder,
      "loop",
      { root },
    );

    expect(res.escalated).toBe(true);
    expect(res.iterations).toBe(3);
  });

  it("logs each tool call when a logger is provided", async () => {
    const events: string[] = [];
    const llm = new MockLLMClient([
      { content: "", toolCalls: [{ id: "1", name: "fs", arguments: { op: "list", path: "." } }] },
      { content: "done", toolCalls: [] },
    ]);
    const registry = new ToolRegistry().register(fsTool);
    await new WorkerRunner({ llm, registry, vaultDir, log: (e, d) => events.push(`${e}:${d}`) }).run(coder, "x", {
      root,
    });
    expect(events.some((e) => e.startsWith("tool:coder:fs"))).toBe(true);
  });
});

describe("WorkerRunner output fallback + metadata", () => {
  it("synthesizes a summary when the final turn is empty after tool calls (the bug)", async () => {
    const llm = new MockLLMClient([
      { content: "", toolCalls: [{ id: "1", name: "fs", arguments: { op: "write", path: "a.ts", content: "x" } }] },
      { content: "", toolCalls: [] },
    ]);
    const registry = new ToolRegistry().register(fsTool);
    const res = await new WorkerRunner({ llm, registry, vaultDir }).run(coder, "go", { root });
    expect(res.output).not.toBe("");
    expect(res.output).toMatch(/fs×1/);
    expect(res.output).toMatch(/a\.ts/);
    expect(res.toolCounts).toEqual({ fs: 1 });
    expect(res.filesTouched).toContain("a.ts");
  });

  it("falls back to the last non-empty content", async () => {
    const llm = new MockLLMClient([
      { content: "did the work", toolCalls: [{ id: "1", name: "fs", arguments: { op: "list", path: "." } }] },
      { content: "", toolCalls: [] },
    ]);
    const registry = new ToolRegistry().register(fsTool);
    const res = await new WorkerRunner({ llm, registry, vaultDir }).run(coder, "go", { root });
    expect(res.output).toBe("did the work");
  });

  it("returns an explicit escalation message instead of empty on maxIterations", async () => {
    const llm = new MockLLMClient([
      { content: "", toolCalls: [{ id: "1", name: "fs", arguments: { op: "list", path: "." } }] },
    ]);
    const registry = new ToolRegistry().register(fsTool);
    const res = await new WorkerRunner({ llm, registry, vaultDir, maxIterations: 1 }).run(coder, "go", { root });
    expect(res.escalated).toBe(true);
    expect(res.output).toMatch(/escalated/);
  });

  it("captures reasoning into the tracer", async () => {
    const llm = new MockLLMClient([{ content: "done", reasoning: "my chain of thought", toolCalls: [] }]);
    const registry = new ToolRegistry().register(fsTool);
    const events: Array<Record<string, unknown>> = [];
    const tracer = {
      emit: (ev: Record<string, unknown>) => events.push(ev),
      appendThinking: (t: string) => events.push({ t: "thinking", text: t }),
      get path() {
        return "trace.jsonl";
      },
    };
    const res = await new WorkerRunner({ llm, registry, vaultDir }).run(coder, "go", { root }, { tracer: tracer as never });
    expect(res.tracePath).toBe("trace.jsonl");
    expect(events.some((e) => e.t === "thinking" && String(e.text).includes("my chain of thought"))).toBe(true);
    expect(events.some((e) => e.t === "iteration")).toBe(true);
  });
});

describe("WorkerRunner output contract enforcement", () => {
  const PLAN_TURN = { content: "## Plan\n1. Write src/a.ts.", toolCalls: [{ id: "1", name: "fs", arguments: { op: "write", path: "src/a.ts", content: "x" } }] };
  const CONFORMANT = {
    content: [
      "## Output",
      "### Files Changed",
      "- src/a.ts — does the thing",
      "### Notes",
      "none",
      "",
      "## Completion Checklist",
      "- [x] wrote src/a.ts — proof: src/a.ts",
    ].join("\n"),
    toolCalls: [],
  };

  it("passes a conformant worker (valid, not corrected)", async () => {
    const llm = new MockLLMClient([PLAN_TURN, CONFORMANT]);
    const registry = new ToolRegistry().register(fsTool);
    const res = await new WorkerRunner({ llm, registry, vaultDir, enforceContract: true }).run(coder, "go", { root });
    expect(res.valid).toBe(true);
    expect(res.corrected).toBe(false);
    expect(res.validationErrors).toEqual([]);
  });

  it("retries once with the errors fed back, then passes (valid, corrected)", async () => {
    const llm = new MockLLMClient([PLAN_TURN, { content: "done", toolCalls: [] }, CONFORMANT]);
    const registry = new ToolRegistry().register(fsTool);
    const res = await new WorkerRunner({ llm, registry, vaultDir, enforceContract: true }).run(coder, "go", { root });
    expect(res.valid).toBe(true);
    expect(res.corrected).toBe(true);
    expect(llm.calls.some((c) => c.messages.some((m) => m.role === "user" && /rejected by the output-contract/i.test(m.content)))).toBe(true);
  });

  it("fails after the single retry when still non-conformant (valid:false, corrected)", async () => {
    const llm = new MockLLMClient([PLAN_TURN, { content: "done", toolCalls: [] }, { content: "still bad", toolCalls: [] }]);
    const registry = new ToolRegistry().register(fsTool);
    const res = await new WorkerRunner({ llm, registry, vaultDir, enforceContract: true }).run(coder, "go", { root });
    expect(res.valid).toBe(false);
    expect(res.corrected).toBe(true);
    expect(res.output).toMatch(/INVALID/);
  });

  it("does not enforce when enforceContract is off (valid:true vacuously)", async () => {
    const llm = new MockLLMClient([{ content: "whatever", toolCalls: [] }]);
    const registry = new ToolRegistry().register(fsTool);
    const res = await new WorkerRunner({ llm, registry, vaultDir }).run(coder, "go", { root });
    expect(res.valid).toBe(true);
    expect(res.output).toBe("whatever");
  });
});

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { WorkerDef } from "@stella/shared";
import { MockLLMClient, ToolRegistry, fsTool, blackboardTool, Blackboard, WorkerRunner } from "./index.js";

const vaultDir = fileURLToPath(new URL("../../thinking/src/fixtures", import.meta.url));

const documenter: WorkerDef = {
  role: "documenter",
  initialPrompt: "Write docs.",
  skills: [],
  tools: ["blackboard"],
  model: { name: "deepseek-v4-pro", thinking: true, reasoningEffort: "max", maxOutputTokens: 1000 },
};

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "engine-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("engine smoke (one worker end-to-end on MOCK)", () => {
  it("runs a worker that writes a blackboard artifact, then finishes", async () => {
    const llm = new MockLLMClient([
      {
        content: "",
        toolCalls: [
          {
            id: "1",
            name: "blackboard",
            arguments: { op: "write", path: "summary.md", content: "# Summary\nAll good." },
          },
        ],
      },
      { content: "Documented.", toolCalls: [] },
    ]);
    const blackboard = new Blackboard(root);
    const registry = new ToolRegistry().register(fsTool).register(blackboardTool);
    const runner = new WorkerRunner({ llm, registry, vaultDir });

    const res = await runner.run(documenter, "summarize the work", { root, blackboard });

    expect(res.escalated).toBe(false);
    expect(res.output).toBe("Documented.");
    expect(res.toolCalls).toHaveLength(1);
    expect(await blackboard.read("summary.md")).toContain("All good.");
  });
});

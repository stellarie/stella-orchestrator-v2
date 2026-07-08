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

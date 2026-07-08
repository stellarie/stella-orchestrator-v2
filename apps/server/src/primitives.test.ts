import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { MockLLMClient } from "@stella/core";
import { buildPrimitives } from "./primitives.js";

const vaultDir = fileURLToPath(new URL("../../../packages/thinking/src/fixtures", import.meta.url));

let root: string;
let gmem: string;
let traces: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "prim-"));
  gmem = mkdtempSync(join(tmpdir(), "gmem-"));
  traces = mkdtempSync(join(tmpdir(), "traces-"));
});
afterEach(() => {
  [root, gmem, traces].forEach((d) => rmSync(d, { recursive: true, force: true }));
});

function opts(llm: MockLLMClient) {
  return { vaultDir, llm, memoryGlobalDir: gmem, traceDir: traces };
}

describe("buildPrimitives", () => {
  it("runs a worker through the wired primitives and writes to the blackboard", async () => {
    const llm = new MockLLMClient([
      { content: "", toolCalls: [{ id: "1", name: "blackboard", arguments: { op: "write", path: "note.md", content: "hi" } }] },
      { content: "done", toolCalls: [] },
    ]);
    const prim = buildPrimitives(root, opts(llm));
    const out = await prim.runWorker("documenter", "write a note");
    expect(out).toContain("done");
    expect(await prim.blackboard.read("note.md")).toBe("hi");
  });

  it("returns a message for an unknown role", async () => {
    const prim = buildPrimitives(root, opts(new MockLLMClient([])));
    expect(await prim.runWorker("nonexistent", "x")).toMatch(/unknown role/);
  });

  it("returns non-empty output with a trace footer even when the worker ends empty", async () => {
    const llm = new MockLLMClient([
      { content: "", toolCalls: [{ id: "1", name: "blackboard", arguments: { op: "write", path: "x.md", content: "y" } }] },
      { content: "", toolCalls: [] },
    ]);
    const prim = buildPrimitives(root, opts(llm));
    const out = await prim.runWorker("documenter", "doc it");
    expect(out).toMatch(/trace:/);
    expect(out).toMatch(/blackboard×1/);
    expect(existsSync(join(traces, "agents"))).toBe(true);
  });

  it("adds .stella/ to the target repo .gitignore on run", async () => {
    const prim = buildPrimitives(root, opts(new MockLLMClient([{ content: "done", toolCalls: [] }])));
    await prim.runWorker("documenter", "x");
    expect(readFileSync(join(root, ".gitignore"), "utf8")).toMatch(/\.stella\//);
  });

  it("exposes a Memory instance", () => {
    const prim = buildPrimitives(root, opts(new MockLLMClient([])));
    expect(prim.memory).toBeDefined();
  });

  it("flags a non-conformant worker as INVALID in the footer", async () => {
    const llm = new MockLLMClient([
      { content: "no plan here", toolCalls: [{ id: "1", name: "blackboard", arguments: { op: "write", path: "x.md", content: "y" } }] },
      { content: "just done, no contract sections", toolCalls: [] },
      { content: "still nothing", toolCalls: [] },
    ]);
    const prim = buildPrimitives(root, opts(llm));
    const out = await prim.runWorker("documenter", "doc it");
    expect(out).toMatch(/INVALID\(contract\)/);
  });
});

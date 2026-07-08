import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { memoryTool } from "./memory-tool.js";
import { Memory, MemoryStore } from "../memory/store.js";
import type { ToolContext } from "./types.js";

let root: string;
let ctx: ToolContext;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "memtool-"));
  const memory = new Memory(new MemoryStore(join(root, "g"), "global"), new MemoryStore(join(root, "p"), "project"));
  ctx = { root, memory, role: "researcher", runId: "run-1" };
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("memoryTool", () => {
  it("propose writes a candidate stamped with role+runId", async () => {
    const res = await memoryTool.execute({ op: "propose", scope: "project", title: "T", body: "B" }, ctx);
    expect(res.ok).toBe(true);
    const cands = await ctx.memory!.project.listCandidates();
    expect(cands[0]).toMatchObject({ title: "T", proposedBy: "researcher", run: "run-1" });
  });

  it("list returns the merged index", async () => {
    const res = await memoryTool.execute({ op: "list" }, ctx);
    expect(res.ok).toBe(true); // empty index is still ok
  });

  it("errors without memory in context", async () => {
    const res = await memoryTool.execute({ op: "list" }, { root });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/no memory/);
  });

  it("rejects an unknown op", async () => {
    const res = await memoryTool.execute({ op: "delete" }, ctx);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/unknown memory op/);
  });
});

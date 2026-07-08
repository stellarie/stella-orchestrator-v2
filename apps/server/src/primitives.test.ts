import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { MockLLMClient } from "@stella/core";
import { buildPrimitives } from "./primitives.js";

const vaultDir = fileURLToPath(new URL("../../../packages/thinking/src/fixtures", import.meta.url));

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "prim-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("buildPrimitives", () => {
  it("runs a worker through the wired primitives and writes to the blackboard", async () => {
    const llm = new MockLLMClient([
      {
        content: "",
        toolCalls: [{ id: "1", name: "blackboard", arguments: { op: "write", path: "note.md", content: "hi" } }],
      },
      { content: "done", toolCalls: [] },
    ]);
    const prim = buildPrimitives(root, { vaultDir, llm });
    const out = await prim.runWorker("documenter", "write a note");
    expect(out).toBe("done");
    expect(await prim.blackboard.read("note.md")).toBe("hi");
  });

  it("returns a message for an unknown role", async () => {
    const prim = buildPrimitives(root, { vaultDir, llm: new MockLLMClient([]) });
    expect(await prim.runWorker("nonexistent", "x")).toMatch(/unknown role/);
  });
});

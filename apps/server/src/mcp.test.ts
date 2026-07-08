import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { MockLLMClient } from "@stella/core";
import { createOrchestratorState } from "./state.js";

const vaultDir = fileURLToPath(new URL("../../../packages/thinking/src/fixtures", import.meta.url));

let root: string;
let gmem: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "mcp-"));
  gmem = mkdtempSync(join(tmpdir(), "gmem-"));
  process.env.STELLA_MEMORY_DIR = gmem;
});
afterEach(() => {
  delete process.env.STELLA_MEMORY_DIR;
  [root, gmem].forEach((d) => rmSync(d, { recursive: true, force: true }));
});

// The MCP curation tools delegate to state.primitives().memory — exercise that path end to end.
describe("memory curation via state/primitives", () => {
  it("write -> list -> read -> forget on the global scope", async () => {
    const state = createOrchestratorState(root, vaultDir, { llm: new MockLLMClient([]) });
    const mem = state.primitives().memory;
    await mem.global.writeEntry(
      {
        name: "n1",
        description: "d1",
        scope: "global",
        type: "reference",
        confidence: "high",
        tags: [],
        source_run: "orchestrator",
        created: "t",
        updated: "t",
      },
      "the fact",
    );
    expect(await mem.global.compileIndex()).toContain("n1");
    expect(await mem.global.readEntry("n1")).toContain("the fact");
    await mem.global.forget("n1");
    expect(await mem.global.compileIndex()).not.toContain("n1");
  });

  it("propose -> candidates -> promote on the project scope", async () => {
    const state = createOrchestratorState(root, vaultDir, { llm: new MockLLMClient([]) });
    const mem = state.primitives().memory;
    const id = await mem.project.proposeCandidate({ title: "t", body: "b", proposedBy: "coder", run: "r1" });
    expect((await mem.project.listCandidates()).map((c) => c.id)).toContain(id);
    await mem.project.promote(id, { name: "promoted", description: "d" });
    expect(await mem.project.readEntry("promoted")).toContain("b");
  });
});

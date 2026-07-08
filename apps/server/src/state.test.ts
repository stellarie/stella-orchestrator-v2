import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { MockLLMClient } from "@stella/core";
import { createOrchestratorState } from "./state.js";

const vaultDir = fileURLToPath(new URL("../../../packages/thinking/src/fixtures", import.meta.url));

let a: string;
let b: string;
beforeEach(() => {
  a = mkdtempSync(join(tmpdir(), "sa-"));
  b = mkdtempSync(join(tmpdir(), "sb-"));
});
afterEach(() => {
  rmSync(a, { recursive: true, force: true });
  rmSync(b, { recursive: true, force: true });
});

describe("createOrchestratorState", () => {
  it("re-points the primitives (blackboard) at a new root on setRepo", async () => {
    const s = createOrchestratorState(a, vaultDir, { llm: new MockLLMClient([]) });
    expect(s.root).toBe(a);
    await s.primitives().blackboard.write("x.md", "in-A");
    expect(existsSync(join(a, ".blackboard", "x.md"))).toBe(true);

    s.setRepo(b);
    expect(s.root).toBe(b);
    await s.primitives().blackboard.write("y.md", "in-B");
    expect(existsSync(join(b, ".blackboard", "y.md"))).toBe(true);
    expect(existsSync(join(a, ".blackboard", "y.md"))).toBe(false);
  });
});

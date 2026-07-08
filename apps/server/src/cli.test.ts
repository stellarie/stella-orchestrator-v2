import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { MockLLMClient } from "@stella/core";
import { main } from "./cli.js";

const vaultDir = fileURLToPath(new URL("../../../packages/thinking/src/fixtures", import.meta.url));

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "cli-"));
  writeFileSync(join(root, "package.json"), JSON.stringify({ scripts: { typecheck: "x", test: "y" } }));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("cli main (autonomous pipeline)", () => {
  it("runs the full pipeline on a MOCK client and reaches PASS", async () => {
    // Every turn returns "PASS": workers finish immediately; the judge sees PASS with gates green.
    const llm = new MockLLMClient(Array.from({ length: 12 }, () => ({ content: "PASS", toolCalls: [] })));
    const res = await main({
      root,
      instruction: "add feature Y",
      mode: "auto",
      vaultDir,
      llm,
      maxReviewCycles: 2,
      gateRunScript: async () => ({ ok: true, output: "" }),
    });
    expect(res.verdict).toBe("PASS");
    expect(res.escalated).toBe(false);
    expect(res.stages).toContain("architect");
    expect(res.stages).toContain("document");
  });
});

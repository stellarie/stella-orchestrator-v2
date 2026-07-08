import { describe, it, expect } from "vitest";
import { tmpdir } from "node:os";
import { shellTool } from "./shell-tool.js";

const root = tmpdir();

describe("shellTool", () => {
  it("runs a command and captures stdout", async () => {
    const r = await shellTool.execute({ command: "node --version" }, { root });
    expect(r.ok).toBe(true);
    expect(r.output).toMatch(/^v\d/);
  });

  it("reports failure for a missing command", async () => {
    const r = await shellTool.execute({ command: "this-command-does-not-exist-xyz-123" }, { root });
    expect(r.ok).toBe(false);
  });
});

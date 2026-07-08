import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitTool } from "./git-tool.js";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "git-"));
  execFileSync("git", ["init", "-q"], { cwd: root });
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("gitTool", () => {
  it("reports status in a repo", async () => {
    const r = await gitTool.execute({ op: "status" }, { root });
    expect(r.ok).toBe(true);
  });

  it("errors on an unknown op", async () => {
    const r = await gitTool.execute({ op: "frobnicate" }, { root });
    expect(r.ok).toBe(false);
  });
});

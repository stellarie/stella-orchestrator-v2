import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Blackboard } from "../blackboard/store.js";
import { blackboardTool } from "./blackboard-tool.js";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "bbtool-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("blackboardTool", () => {
  it("writes and reads through the context blackboard", async () => {
    const blackboard = new Blackboard(root);
    const w = await blackboardTool.execute(
      { op: "write", path: "notes.md", content: "hi" },
      { root, blackboard },
    );
    expect(w.ok).toBe(true);
    const r = await blackboardTool.execute({ op: "read", path: "notes.md" }, { root, blackboard });
    expect(r.output).toBe("hi");
  });

  it("errors without a blackboard in context", async () => {
    const r = await blackboardTool.execute({ op: "read", path: "x" }, { root });
    expect(r.ok).toBe(false);
  });
});

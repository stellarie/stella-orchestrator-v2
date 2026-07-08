import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorkerTracer } from "./trace.js";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "trace-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("WorkerTracer", () => {
  it("appends valid JSONL lines and creates missing dirs", () => {
    const file = join(root, "agents", "run-1.jsonl");
    const t = new WorkerTracer(file);
    t.emit({ t: "run_start", role: "coder" });
    t.emit({ t: "iteration", i: 1, content: "hi" });
    const lines = readFileSync(file, "utf8").trim().split("\n");
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0]!)).toMatchObject({ t: "run_start", role: "coder" });
    expect(t.path).toBe(file);
  });

  it("writes a thinking sidecar next to the jsonl", () => {
    const file = join(root, "agents", "run-2.jsonl");
    const t = new WorkerTracer(file);
    t.appendThinking("## Iteration 1\n\nthought");
    expect(existsSync(join(root, "agents", "run-2.thinking.md"))).toBe(true);
  });

  it("swallows errors on an unwritable path (best-effort)", () => {
    const filePath = join(root, "afile");
    writeFileSync(filePath, "x"); // a file, not a dir
    const t = new WorkerTracer(join(filePath, "x.jsonl")); // parent is a file -> mkdir fails
    expect(() => t.emit({ t: "x" })).not.toThrow();
    expect(() => t.appendThinking("y")).not.toThrow();
  });
});

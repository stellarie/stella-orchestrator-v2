import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Blackboard } from "./store.js";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "bb-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("Blackboard", () => {
  it("writes then reads under .blackboard/", async () => {
    const bb = new Blackboard(root);
    await bb.write("plan.md", "the plan");
    expect(await bb.read("plan.md")).toBe("the plan");
  });

  it("lists written entries recursively", async () => {
    const bb = new Blackboard(root);
    await bb.write("a.md", "1");
    await bb.write("sub/b.md", "2");
    const entries = await bb.list();
    expect(entries.some((e) => e.endsWith("a.md"))).toBe(true);
    expect(entries.some((e) => e.endsWith("b.md"))).toBe(true);
  });

  it("jails paths to the blackboard folder", async () => {
    const bb = new Blackboard(root);
    await expect(bb.write("../escape.md", "x")).rejects.toThrow(/escapes jail/);
  });
});

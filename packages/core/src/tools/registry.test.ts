import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ToolRegistry } from "./registry.js";
import { fsTool } from "./fs-tool.js";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "reg-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("ToolRegistry", () => {
  it("lists registered tool schemas", () => {
    const reg = new ToolRegistry().register(fsTool);
    expect(reg.list().map((s) => s.name)).toContain("fs");
  });

  it("dispatches to a registered tool", async () => {
    const reg = new ToolRegistry().register(fsTool);
    const w = await reg.dispatch("fs", { op: "write", path: "a.txt", content: "z" }, { root });
    expect(w.ok).toBe(true);
    const rd = await reg.dispatch("fs", { op: "read", path: "a.txt" }, { root });
    expect(rd.output).toBe("z");
  });

  it("returns an error for unknown tools", async () => {
    const r = await new ToolRegistry().dispatch("nope", {}, { root });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/unknown tool/);
  });
});

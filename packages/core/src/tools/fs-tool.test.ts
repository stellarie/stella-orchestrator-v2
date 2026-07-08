import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fsTool } from "./fs-tool.js";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "fsjail-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("fsTool", () => {
  it("writes then reads within the jail", async () => {
    const w = await fsTool.execute({ op: "write", path: "sub/a.txt", content: "hello" }, { root });
    expect(w.ok).toBe(true);
    const r = await fsTool.execute({ op: "read", path: "sub/a.txt" }, { root });
    expect(r.ok).toBe(true);
    expect(r.output).toBe("hello");
  });

  it("refuses to read outside the jail", async () => {
    const r = await fsTool.execute({ op: "read", path: "../escape.txt" }, { root });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/escapes jail/);
  });

  it("lists directory contents", async () => {
    await fsTool.execute({ op: "write", path: "x.txt", content: "1" }, { root });
    const l = await fsTool.execute({ op: "list", path: "." }, { root });
    expect(l.output).toContain("x.txt");
  });
});

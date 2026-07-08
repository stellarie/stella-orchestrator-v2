import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GateRunner } from "./runner.js";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "gate-"));
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({ scripts: { typecheck: "tsc", test: "vitest", build: "tsc -b" } }),
  );
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("GateRunner", () => {
  it("detects gates present in package.json, in canonical order", async () => {
    const detected = await new GateRunner(root).detect();
    expect(detected).toEqual(["typecheck", "build", "test"]); // lint absent
  });

  it("runs detected gates in order and reports pass/fail", async () => {
    const calls: string[] = [];
    const gr = new GateRunner(root, {
      runScript: async (script) => {
        calls.push(script);
        return { ok: script !== "test", output: `${script} ran` };
      },
    });
    const results = await gr.run();
    expect(calls).toEqual(["typecheck", "build", "test"]);
    expect(results.find((r) => r.kind === "typecheck")?.passed).toBe(true);
    expect(results.find((r) => r.kind === "test")?.passed).toBe(false);
  });
});

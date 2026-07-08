import { describe, it, expect } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLogger } from "./log.js";

describe("createLogger", () => {
  it("writes events (with detail) to the sink", () => {
    const lines: string[] = [];
    const log = createLogger("srv", { sink: (l) => lines.push(l), enabled: true });
    log("server.start", "target=/x");
    expect(lines[0]).toContain("[srv] server.start");
    expect(lines[0]).toContain("target=/x");
  });

  it("suppresses output when disabled", () => {
    const lines: string[] = [];
    const log = createLogger("srv", { sink: (l) => lines.push(l), enabled: false });
    log("anything");
    expect(lines).toHaveLength(0);
  });

  it("also appends every line to a file when `file` is set", () => {
    const dir = mkdtempSync(join(tmpdir(), "log-"));
    const path = join(dir, "run.log");
    const log = createLogger("mcp", { file: path });
    log("server.ready", "listening");
    log("run_worker", "coder");
    const out = readFileSync(path, "utf8");
    expect(out).toContain("[mcp] server.ready: listening");
    expect(out).toContain("[mcp] run_worker: coder");
    rmSync(dir, { recursive: true, force: true });
  });
});

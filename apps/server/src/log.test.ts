import { describe, it, expect } from "vitest";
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
});

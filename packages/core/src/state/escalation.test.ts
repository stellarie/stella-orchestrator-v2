import { describe, it, expect } from "vitest";
import { IterationTracker } from "./escalation.js";

describe("IterationTracker", () => {
  it("increments counts per role independently", () => {
    const t = new IterationTracker();
    expect(t.incr("coder")).toBe(1);
    expect(t.incr("coder")).toBe(2);
    expect(t.get("coder")).toBe(2);
    expect(t.get("tester")).toBe(0);
  });

  it("escalates once the cap is reached", () => {
    const t = new IterationTracker();
    t.incr("coder");
    t.incr("coder");
    expect(t.shouldEscalate("coder", 3)).toBe(false);
    t.incr("coder");
    expect(t.shouldEscalate("coder", 3)).toBe(true);
  });
});

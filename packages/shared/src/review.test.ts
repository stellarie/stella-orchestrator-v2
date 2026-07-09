import { describe, it, expect } from "vitest";
import { ReviewFindingSchema, ReviewReportSchema } from "./review.js";

describe("review schema", () => {
  const good = {
    severity: "blocker",
    ref: "manifest: sanitizeDecision()",
    file: "src/engine.ts",
    line: 42,
    problem: "helper inlined instead of exported",
    requiredFix: "extract and export sanitizeDecision()",
    unit: "src/engine.ts",
  };

  it("accepts a well-formed finding, line optional", () => {
    expect(ReviewFindingSchema.parse(good).severity).toBe("blocker");
    const { line: _drop, ...noLine } = good;
    expect(ReviewFindingSchema.parse(noLine).line).toBeUndefined();
  });

  it("rejects an unknown severity", () => {
    expect(() => ReviewFindingSchema.parse({ ...good, severity: "nit" })).toThrow();
  });

  it("rejects a finding missing requiredFix", () => {
    const { requiredFix: _drop, ...bad } = good;
    expect(() => ReviewFindingSchema.parse(bad)).toThrow();
  });

  it("parses a report with a findings array", () => {
    expect(ReviewReportSchema.parse({ findings: [good] }).findings).toHaveLength(1);
    expect(ReviewReportSchema.parse({ findings: [] }).findings).toEqual([]);
  });
});

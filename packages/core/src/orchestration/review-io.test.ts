import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ReviewFinding } from "@stella/shared";
import { Blackboard } from "../blackboard/store.js";
import {
  parseReviewReport,
  readDraftFindings,
  composeReworkPrompt,
  composeReviewRework,
  formatReport,
} from "./review-io.js";

const f = (over: Partial<ReviewFinding> = {}): ReviewFinding => ({
  severity: "major",
  ref: "manifest: foo()",
  file: "src/a.ts",
  problem: "missing",
  requiredFix: "add foo()",
  unit: "src/a.ts",
  ...over,
});

describe("parseReviewReport", () => {
  it("parses a fenced JSON block", () => {
    const text = "here it is:\n```json\n{\"findings\":[]}\n```\ndone";
    expect(parseReviewReport(text)?.findings).toEqual([]);
  });
  it("parses bare JSON", () => {
    expect(parseReviewReport('{"findings":[]}')?.findings).toEqual([]);
  });
  it("returns null for garbage", () => {
    expect(parseReviewReport("no json here")).toBeNull();
  });
});

describe("composeReworkPrompt / composeReviewRework", () => {
  it("names the unit and every finding's ref, problem, fix, and location", () => {
    const p = composeReworkPrompt("src/a.ts", [f({ line: 12 })]);
    expect(p).toContain("src/a.ts");
    expect(p).toContain("manifest: foo()");
    expect(p).toContain("missing");
    expect(p).toContain("add foo()");
    expect(p).toContain("src/a.ts:12");
    expect(p).toContain("do NOT rebuild");
  });
  it("groups findings by unit into separate blocks", () => {
    const rework = composeReviewRework([f({ unit: "src/a.ts" }), f({ unit: "src/b.ts", ref: "plan: B2" })]);
    expect(rework).toContain("rework for src/a.ts");
    expect(rework).toContain("rework for src/b.ts");
    expect(rework).toContain("plan: B2");
  });
});

describe("formatReport", () => {
  it("says PASS when there are no findings", () => {
    expect(formatReport({ findings: [] })).toContain("PASS");
  });
  it("lists findings otherwise", () => {
    expect(formatReport({ findings: [f()] })).toContain("manifest: foo()");
  });
});

describe("readDraftFindings", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "rio-"));
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("returns [] when the file is absent", async () => {
    expect(await readDraftFindings(new Blackboard(root))).toEqual([]);
  });
  it("returns [] when the file is invalid", async () => {
    const bb = new Blackboard(root);
    await bb.write("review-findings.json", "not json");
    expect(await readDraftFindings(bb)).toEqual([]);
  });
  it("returns the findings when present and valid", async () => {
    const bb = new Blackboard(root);
    await bb.write("review-findings.json", JSON.stringify({ findings: [f()] }));
    const out = await readDraftFindings(bb);
    expect(out).toHaveLength(1);
    expect(out[0]?.ref).toBe("manifest: foo()");
  });
});

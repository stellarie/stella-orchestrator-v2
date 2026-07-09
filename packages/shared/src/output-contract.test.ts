import { describe, it, expect } from "vitest";
import { ROLE_OUTPUT_SECTIONS, ROLE_FILE_SECTION } from "./output-contract.js";

describe("output-contract maps", () => {
  it("has required sections for every role", () => {
    expect(ROLE_OUTPUT_SECTIONS.coder).toEqual(["Files Changed", "Notes"]);
    expect(ROLE_OUTPUT_SECTIONS.researcher).toContain("Sources");
    for (const role of ["researcher", "proposer", "red-teamer", "coder", "test-writer", "documenter", "reviewer"] as const) {
      expect(ROLE_OUTPUT_SECTIONS[role].length).toBeGreaterThan(0);
    }
    expect(ROLE_OUTPUT_SECTIONS.reviewer).toEqual(["Findings"]);
  });
  it("marks coder + test-writer file sections for cross-check", () => {
    expect(ROLE_FILE_SECTION.coder).toBe("Files Changed");
    expect(ROLE_FILE_SECTION["test-writer"]).toBe("Tests Added");
    expect(ROLE_FILE_SECTION.documenter).toBeUndefined();
  });
});

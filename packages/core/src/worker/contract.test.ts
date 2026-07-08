import { describe, it, expect } from "vitest";
import { validateWorkerOutput } from "./contract.js";

const PLAN = "## Plan\n1. Do the thing.";
const coderFinal = [
  "## Output",
  "### Files Changed",
  "- src/a.ts — does the thing",
  "### Notes",
  "No dependency changes.",
  "",
  "## Completion Checklist",
  "- [x] wrote the file — proof: src/a.ts",
].join("\n");

describe("validateWorkerOutput", () => {
  it("accepts a fully-conformant coder output whose file claim is backed by filesTouched", () => {
    const r = validateWorkerOutput({ role: "coder", firstAnnouncement: PLAN, finalOutput: coderFinal, filesTouched: ["src/a.ts"] });
    expect(r.valid).toBe(true);
    expect(r.errors).toEqual([]);
  });

  it("rejects a missing ## Plan announcement", () => {
    const r = validateWorkerOutput({ role: "coder", firstAnnouncement: "let me start", finalOutput: coderFinal, filesTouched: ["src/a.ts"] });
    expect(r.valid).toBe(false);
    expect(r.errors.join(" ")).toMatch(/Plan/);
  });

  it("rejects a missing role section", () => {
    const noNotes = coderFinal.replace("### Notes\nNo dependency changes.\n", "");
    const r = validateWorkerOutput({ role: "coder", firstAnnouncement: PLAN, finalOutput: noNotes, filesTouched: ["src/a.ts"] });
    expect(r.valid).toBe(false);
    expect(r.errors.join(" ")).toMatch(/Notes/);
  });

  it("rejects an unchecked checklist item", () => {
    const unchecked = coderFinal.replace("- [x] wrote", "- [ ] wrote");
    const r = validateWorkerOutput({ role: "coder", firstAnnouncement: PLAN, finalOutput: unchecked, filesTouched: ["src/a.ts"] });
    expect(r.valid).toBe(false);
    expect(r.errors.join(" ")).toMatch(/unchecked/);
  });

  it("rejects a checklist item with no proof", () => {
    const noProof = coderFinal.replace("- [x] wrote the file — proof: src/a.ts", "- [x] wrote the file");
    const r = validateWorkerOutput({ role: "coder", firstAnnouncement: PLAN, finalOutput: noProof, filesTouched: ["src/a.ts"] });
    expect(r.valid).toBe(false);
    expect(r.errors.join(" ")).toMatch(/proof/);
  });

  it("rejects a proof that claims a file the worker never wrote", () => {
    const r = validateWorkerOutput({ role: "coder", firstAnnouncement: PLAN, finalOutput: coderFinal, filesTouched: ["src/other.ts"] });
    expect(r.valid).toBe(false);
    expect(r.errors.join(" ")).toMatch(/never wrote|src\/a\.ts/);
  });

  it("accepts a narrative (non-path) proof without cross-checking it", () => {
    const rf = [
      "## Output",
      "### Findings",
      "- the sky is blue",
      "### Sources",
      "- https://example.com",
      "",
      "## Completion Checklist",
      "- [x] gathered sources — proof: cited 1 source above",
    ].join("\n");
    const r = validateWorkerOutput({ role: "researcher", firstAnnouncement: PLAN, finalOutput: rf, filesTouched: [] });
    expect(r.valid).toBe(true);
  });

  it("rejects a missing completion checklist", () => {
    const noChecklist = coderFinal.split("## Completion Checklist")[0]!;
    const r = validateWorkerOutput({ role: "coder", firstAnnouncement: PLAN, finalOutput: noChecklist, filesTouched: ["src/a.ts"] });
    expect(r.valid).toBe(false);
    expect(r.errors.join(" ")).toMatch(/Completion Checklist/);
  });
});

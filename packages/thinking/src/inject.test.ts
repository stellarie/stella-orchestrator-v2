import { describe, it, expect } from "vitest";
import { fileURLToPath } from "node:url";
import { buildWorkerSystemPrompt } from "./inject.js";

const vaultDir = fileURLToPath(new URL("./fixtures", import.meta.url));

describe("buildWorkerSystemPrompt", () => {
  const prompt = buildWorkerSystemPrompt({
    role: "coder",
    rolePrompt: "Implement only the files named in your instruction.",
    vaultDir,
    skills: ["namespace-scope-lock"],
  });

  it("starts with the preamble", () => {
    expect(prompt.startsWith("You are a worker agent")).toBe(true);
  });
  it("includes the role emphasis for coder", () => {
    expect(prompt).toContain("Emphasis: Verification-and-Doneness");
  });
  it("includes the compiled framework body", () => {
    expect(prompt).toContain("# Heuristics");
  });
  it("includes the role prompt and skills", () => {
    expect(prompt).toContain("Implement only the files named");
    expect(prompt).toContain("namespace-scope-lock");
  });
});

describe("buildWorkerSystemPrompt memory injection", () => {
  it("renders a Memory section when memoryIndex is provided", () => {
    const out = buildWorkerSystemPrompt({
      role: "researcher",
      rolePrompt: "do research",
      vaultDir,
      memoryIndex: "### Global memory\n- [[a-fact]] — hook A",
    });
    expect(out).toContain("## Memory");
    expect(out).toContain("a-fact");
    expect(out).toContain("hook A");
  });

  it("omits the Memory section when no index is given", () => {
    const out = buildWorkerSystemPrompt({ role: "researcher", rolePrompt: "do research", vaultDir });
    expect(out).not.toContain("## Memory");
  });
});

describe("buildWorkerSystemPrompt output contract", () => {
  it("injects the contract + role sections when contract:true", () => {
    const out = buildWorkerSystemPrompt({ role: "coder", rolePrompt: "impl", vaultDir, contract: true });
    expect(out).toContain("## Plan");
    expect(out).toContain("## Completion Checklist");
    expect(out).toContain("### Files Changed");
    expect(out).toContain("### Notes");
  });
  it("omits the contract when contract is absent", () => {
    const out = buildWorkerSystemPrompt({ role: "coder", rolePrompt: "impl", vaultDir });
    expect(out).not.toContain("## Completion Checklist");
  });
});

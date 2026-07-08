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
